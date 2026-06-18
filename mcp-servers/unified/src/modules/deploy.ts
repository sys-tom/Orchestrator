/**
 * Deploy Module v4
 * Docker build + Helm deploy + Kubernetes health-check.
 * Language-agnostic: every backend becomes a Docker image, deployed via Helm.
 */

import * as fs        from "fs";
import * as path      from "path";
import { exec }       from "../utils/executor.js";
import { Logger }     from "../utils/logger.js";

const log = new Logger("deploy");

// Log output cap — raw docker/helm output can be thousands of lines.
// Agent needs the tail (errors are at the end), not the full build transcript.
const LOG_MAX_CHARS = 3000;
function capLog(log: string): string {
  if (log.length <= LOG_MAX_CHARS) return log;
  const tail = log.slice(-LOG_MAX_CHARS);
  return `[...truncated ${log.length - LOG_MAX_CHARS} chars...]\n${tail}`;
}



export interface DeployConfig {
  service_name:      string;
  language:          string;
  image_name:        string;
  image_tag:         string;
  registry:          string;
  dockerfile_path:   string;
  build_context:     string;
  helm_chart_path:   string;
  helm_values_path?: string;
  helm_namespace:    string;
  helm_release_name: string;
  env_vars?:         Record<string, string>;
}

export interface BuildResult {
  success:     boolean;
  image_full:  string;
  build_log:   string;
  duration_ms: number;
}

export interface PushResult {
  success:     boolean;
  image_full:  string;
  push_log:    string;
  duration_ms: number;
}

export interface DeployResult {
  success:     boolean;
  release_name:string;
  namespace:   string;
  revision:    number;
  status:      string;
  deploy_log:  string;
  duration_ms: number;
}

export interface PodStatus {
  name:     string;
  ready:    boolean;
  status:   string;
  restarts: number;
  age:      string;
}

export interface HealthStatus {
  healthy:      boolean;
  pods:         PodStatus[];
  service_url?: string;
  checked_at:   string;
}

// ──────────────────────────── Docker Build ────────────────────────────────

export async function buildImage(cfg: DeployConfig): Promise<BuildResult> {
  const start    = Date.now();
  const imageFull = `${cfg.registry}/${cfg.image_name}:${cfg.image_tag}`;

  if (cfg.image_tag === "latest") {
    log.warn("building with :latest tag is discouraged in production", { image: imageFull });
  }

  const buildArgs = cfg.env_vars
    ? Object.entries(cfg.env_vars).flatMap(([k, v]) => ["--build-arg", `${k}=${v}`])
    : [];

  const args = [
    "build",
    "-f", cfg.dockerfile_path,
    "-t", imageFull,
    ...buildArgs,
    cfg.build_context,
  ];

  log.info("building image", { image: imageFull });
  const r = await exec("docker", args, { cwd: cfg.build_context, timeout: 600_000 });

  return {
    success:     r.success,
    image_full:  imageFull,
    build_log:   capLog(r.stdout + r.stderr),
    duration_ms: Date.now() - start,
  };
}

// ──────────────────────────── Docker Push ─────────────────────────────────

export async function pushImage(cfg: DeployConfig): Promise<PushResult> {
  const start     = Date.now();
  const imageFull = `${cfg.registry}/${cfg.image_name}:${cfg.image_tag}`;

  log.info("pushing image", { image: imageFull });
  const r = await exec("docker", ["push", imageFull], { cwd: cfg.build_context, timeout: 300_000 });

  return {
    success:     r.success,
    image_full:  imageFull,
    push_log:    capLog(r.stdout + r.stderr),
    duration_ms: Date.now() - start,
  };
}

// ──────────────────────────── Helm Deploy ────────────────────────────────

export async function helmDeploy(cfg: DeployConfig): Promise<DeployResult> {
  const start = Date.now();

  const args = [
    "upgrade", "--install",
    cfg.helm_release_name,
    cfg.helm_chart_path,
    "--namespace",    cfg.helm_namespace,
    "--create-namespace",
    "--set",          `image.repository=${cfg.registry}/${cfg.image_name}`,
    "--set",          `image.tag=${cfg.image_tag}`,
    "--wait",
    "--timeout",      "5m",
    ...(cfg.helm_values_path ? ["-f", cfg.helm_values_path] : []),
  ];

  log.info("helm deploy", { release: cfg.helm_release_name, namespace: cfg.helm_namespace });
  const r = await exec("helm", args, { timeout: 360_000 });

  // Fetch revision and status
  const statusArgs = [
    "status", cfg.helm_release_name,
    "--namespace", cfg.helm_namespace,
    "-o", "json",
  ];
  const sr = await exec("helm", statusArgs);

  let revision = 0;
  let status   = "unknown";
  try {
    const sd = JSON.parse(sr.stdout) as { version?: number; info?: { status?: string } };
    revision = sd.version ?? 0;
    status   = sd.info?.status ?? "unknown";
  } catch { /* status stays unknown */ }

  return {
    success:      r.success,
    release_name: cfg.helm_release_name,
    namespace:    cfg.helm_namespace,
    revision,
    status,
    deploy_log:   capLog(r.stdout + r.stderr),
    duration_ms:  Date.now() - start,
  };
}

// ──────────────────────────── Rollback ───────────────────────────────────

export async function helmRollback(
  releaseName: string,
  namespace:   string,
  revision?:   number,
): Promise<{ success: boolean; log: string }> {
  const args = [
    "rollback", releaseName,
    ...(revision != null ? [String(revision)] : []),
    "--namespace", namespace,
    "--wait",
  ];
  log.info("helm rollback", { release: releaseName, namespace, revision });
  const r = await exec("helm", args, { timeout: 120_000 });
  return { success: r.success, log: capLog(r.stdout + r.stderr) };
}

// ──────────────────────────── Health Check ───────────────────────────────

function parsePods(json: string): PodStatus[] {
  try {
    const data = JSON.parse(json) as {
      items?: Array<{
        metadata: { name: string; creationTimestamp?: string };
        status:   {
          phase?: string;
          containerStatuses?: Array<{ ready: boolean; restartCount?: number }>;
        };
      }>;
    };
    return (data.items ?? []).map(pod => ({
      name:     pod.metadata.name,
      ready:    pod.status.containerStatuses?.every(c => c.ready) ?? false,
      status:   pod.status.phase ?? "Unknown",
      restarts: pod.status.containerStatuses?.[0]?.restartCount ?? 0,
      age:      pod.metadata.creationTimestamp ?? "",
    }));
  } catch {
    return [];
  }
}

export async function getPodsStatus(namespace: string, labelSelector?: string): Promise<PodStatus[]> {
  const args = [
    "get", "pods",
    "--namespace", namespace,
    "-o", "json",
    ...(labelSelector ? ["-l", labelSelector] : []),
  ];
  const r = await exec("kubectl", args);
  return r.success ? parsePods(r.stdout) : [];
}

export async function healthCheck(cfg: DeployConfig): Promise<HealthStatus> {
  const pods = await getPodsStatus(cfg.helm_namespace, `app.kubernetes.io/name=${cfg.service_name}`);

  const svcArgs = [
    "get", "svc", cfg.service_name,
    "--namespace", cfg.helm_namespace,
    "-o", "jsonpath={.status.loadBalancer.ingress[0].ip}",
  ];
  const svcR = await exec("kubectl", svcArgs);
  const serviceUrl = svcR.success && svcR.stdout.trim()
    ? `http://${svcR.stdout.trim()}`
    : undefined;

  const healthy = pods.length > 0 && pods.every(p => p.ready);
  log.info("health check", { service: cfg.service_name, healthy, pods: pods.length });

  return { healthy, pods, service_url: serviceUrl, checked_at: new Date().toISOString() };
}

// ──────────────────────── Full Deploy Pipeline ────────────────────────────

export async function fullDeploy(
  cfg:        DeployConfig,
  skipBuild = false,
): Promise<{
  build?:   BuildResult;
  push?:    PushResult;
  deploy:   DeployResult;
  health:   HealthStatus;
  success:  boolean;
  failed_stage?: string;
}> {
  if (!skipBuild) {
    const build = await buildImage(cfg);
    if (!build.success) return { build, deploy: { success: false } as DeployResult, health: { healthy: false, pods: [], checked_at: new Date().toISOString() }, success: false, failed_stage: "build" };

    const push = await pushImage(cfg);
    if (!push.success) return { build, push, deploy: { success: false } as DeployResult, health: { healthy: false, pods: [], checked_at: new Date().toISOString() }, success: false, failed_stage: "push" };

    const deploy = await helmDeploy(cfg);
    if (!deploy.success) return { build, push, deploy, health: { healthy: false, pods: [], checked_at: new Date().toISOString() }, success: false, failed_stage: "deploy" };

    const health = await healthCheck(cfg);
    return { build, push, deploy, health, success: health.healthy };
  }

  const deploy = await helmDeploy(cfg);
  if (!deploy.success) return { deploy, health: { healthy: false, pods: [], checked_at: new Date().toISOString() }, success: false, failed_stage: "deploy" };

  const health = await healthCheck(cfg);
  return { deploy, health, success: health.healthy };
}
