#!/usr/bin/env node
/**
 * Deploy MCP Server v4
 * Docker + Helm deployment automation.
 * Language-agnostic: any backend compiles to a Docker image and is deployed via Helm.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { spawnSync, execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────── Types ────────────────────────────────────

interface DeployConfig {
  service_name: string;
  language: string;         // drives build command selection
  image_name: string;
  image_tag: string;
  registry: string;
  dockerfile_path: string;
  build_context: string;
  helm_chart_path: string;
  helm_values_path?: string;
  helm_namespace: string;
  helm_release_name: string;
  env_vars?: Record<string, string>;
}

interface BuildResult {
  success: boolean;
  image_full: string;
  build_log: string;
  duration_ms: number;
}

interface PushResult {
  success: boolean;
  image_full: string;
  push_log: string;
  duration_ms: number;
}

interface DeployResult {
  success: boolean;
  release_name: string;
  namespace: string;
  revision: number;
  status: string;
  deploy_log: string;
  duration_ms: number;
}

interface HealthStatus {
  healthy: boolean;
  pods: PodStatus[];
  service_url?: string;
  checked_at: string;
}

interface PodStatus {
  name: string;
  ready: boolean;
  status: string;
  restarts: number;
  age: string;
}

// ─────────────────────────── Build Commands ──────────────────────────────

const BUILD_COMMANDS: Record<string, string> = {
  python:     "pip install -r requirements.txt",
  go:         "go build ./...",
  java:       "mvn package -DskipTests -q",
  java_gradle:"./gradlew build -x test",
  csharp:     "dotnet publish -c Release",
  cpp:        "cmake --build build/",
  vue:        "npm run build",
  javascript: "npm run build",
  react:      "npm run build",
  generic:    "echo 'No pre-build step'",
};

function exec(cmd: string, cwd: string, timeout = 300000): { stdout: string; stderr: string; success: boolean } {
  const parts = cmd.split(" ");
  const result = spawnSync(parts[0], parts.slice(1), {
    cwd,
    timeout,
    encoding: "utf-8",
  });
  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    success: result.status === 0,
  };
}

// ────────────────────────────── Docker Build ──────────────────────────────

function buildImage(config: DeployConfig): BuildResult {
  const start = Date.now();
  const imageFull = `${config.registry}/${config.image_name}:${config.image_tag}`;

  const buildArgs = config.env_vars
    ? Object.entries(config.env_vars).map(([k, v]) => `--build-arg ${k}=${v}`).join(" ")
    : "";

  const cmd = `docker build -f ${config.dockerfile_path} -t ${imageFull} ${buildArgs} ${config.build_context}`;
  const result = exec(cmd, config.build_context, 600000);

  return {
    success: result.success,
    image_full: imageFull,
    build_log: result.stdout + result.stderr,
    duration_ms: Date.now() - start,
  };
}

function pushImage(config: DeployConfig): PushResult {
  const start = Date.now();
  const imageFull = `${config.registry}/${config.image_name}:${config.image_tag}`;
  const result = exec(`docker push ${imageFull}`, config.build_context, 300000);
  return {
    success: result.success,
    image_full: imageFull,
    push_log: result.stdout + result.stderr,
    duration_ms: Date.now() - start,
  };
}

// ──────────────────────────── Helm Deploy ────────────────────────────────

function helmDeploy(config: DeployConfig): DeployResult {
  const start = Date.now();
  const imageFull = `${config.registry}/${config.image_name}:${config.image_tag}`;

  const valuesFlag = config.helm_values_path ? `-f ${config.helm_values_path}` : "";
  const setFlags = `--set image.repository=${config.registry}/${config.image_name} --set image.tag=${config.image_tag}`;
  const cmd = `helm upgrade --install ${config.helm_release_name} ${config.helm_chart_path} --namespace ${config.helm_namespace} --create-namespace ${valuesFlag} ${setFlags} --wait --timeout 5m`;

  const result = exec(cmd, process.cwd(), 360000);

  // Parse helm status
  const statusResult = exec(
    `helm status ${config.helm_release_name} --namespace ${config.helm_namespace} -o json`,
    process.cwd()
  );
  let revision = 0, status = "unknown";
  try {
    const statusData = JSON.parse(statusResult.stdout);
    revision = statusData.version ?? 0;
    status = statusData.info?.status ?? "unknown";
  } catch {}

  return {
    success: result.success,
    release_name: config.helm_release_name,
    namespace: config.helm_namespace,
    revision,
    status,
    deploy_log: result.stdout + result.stderr,
    duration_ms: Date.now() - start,
  };
}

function helmRollback(releaseName: string, namespace: string, revision?: number): { success: boolean; log: string } {
  const revArg = revision ? String(revision) : "";
  const result = exec(
    `helm rollback ${releaseName} ${revArg} --namespace ${namespace} --wait`,
    process.cwd()
  );
  return { success: result.success, log: result.stdout + result.stderr };
}

// ──────────────────────────── K8s Health Check ───────────────────────────

function getPodsStatus(namespace: string, labelSelector?: string): PodStatus[] {
  const selectorFlag = labelSelector ? `-l ${labelSelector}` : "";
  const result = exec(
    `kubectl get pods --namespace ${namespace} ${selectorFlag} -o json`,
    process.cwd()
  );
  if (!result.success) return [];

  try {
    const data = JSON.parse(result.stdout);
    return (data.items ?? []).map((pod: any) => ({
      name: pod.metadata.name,
      ready: pod.status.containerStatuses?.every((c: any) => c.ready) ?? false,
      status: pod.status.phase ?? "Unknown",
      restarts: pod.status.containerStatuses?.[0]?.restartCount ?? 0,
      age: pod.metadata.creationTimestamp ?? "",
    }));
  } catch { return []; }
}

function healthCheck(config: DeployConfig): HealthStatus {
  const pods = getPodsStatus(config.helm_namespace, `app.kubernetes.io/name=${config.service_name}`);
  const allReady = pods.length > 0 && pods.every(p => p.ready);

  // Try to get service URL
  const svcResult = exec(
    `kubectl get svc ${config.service_name} --namespace ${config.helm_namespace} -o jsonpath='{.status.loadBalancer.ingress[0].ip}'`,
    process.cwd()
  );
  const serviceUrl = svcResult.success && svcResult.stdout ? `http://${svcResult.stdout}` : undefined;

  return {
    healthy: allReady,
    pods,
    service_url: serviceUrl,
    checked_at: new Date().toISOString(),
  };
}

// ─────────────────────────────── MCP Setup ────────────────────────────────

const TOOLS: Tool[] = [
  {
    name: "build_image",
    description: "Build a Docker image from the project source.",
    inputSchema: {
      type: "object",
      properties: {
        config: { type: "object", description: "DeployConfig object" },
      },
      required: ["config"],
    },
  },
  {
    name: "push_image",
    description: "Push a Docker image to the registry.",
    inputSchema: {
      type: "object",
      properties: {
        config: { type: "object" },
      },
      required: ["config"],
    },
  },
  {
    name: "deploy",
    description: "Full deploy pipeline: build → push → helm upgrade --install.",
    inputSchema: {
      type: "object",
      properties: {
        config: { type: "object", description: "DeployConfig object" },
        skip_build: { type: "boolean", description: "Skip docker build (image already exists)" },
      },
      required: ["config"],
    },
  },
  {
    name: "rollback",
    description: "Roll back a Helm release to the previous (or specified) revision.",
    inputSchema: {
      type: "object",
      properties: {
        release_name: { type: "string" },
        namespace: { type: "string" },
        revision: { type: "number", description: "Target revision (omit for previous)" },
      },
      required: ["release_name", "namespace"],
    },
  },
  {
    name: "health_check",
    description: "Check the health of a deployed service (pod readiness, service URL).",
    inputSchema: {
      type: "object",
      properties: {
        config: { type: "object" },
      },
      required: ["config"],
    },
  },
  {
    name: "get_pods_status",
    description: "Get current pod statuses for a namespace.",
    inputSchema: {
      type: "object",
      properties: {
        namespace: { type: "string" },
        label_selector: { type: "string" },
      },
      required: ["namespace"],
    },
  },
  {
    name: "get_deploy_logs",
    description: "Get logs from a deployed pod.",
    inputSchema: {
      type: "object",
      properties: {
        namespace: { type: "string" },
        pod_name: { type: "string" },
        container: { type: "string" },
        tail_lines: { type: "number", default: 100 },
      },
      required: ["namespace", "pod_name"],
    },
  },
  {
    name: "get_rollout_status",
    description: "Get the rollout status of a Kubernetes deployment.",
    inputSchema: {
      type: "object",
      properties: {
        deployment_name: { type: "string" },
        namespace: { type: "string" },
      },
      required: ["deployment_name", "namespace"],
    },
  },
];

const server = new Server(
  { name: "deploy", version: "4.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    switch (name) {
      case "build_image": {
        const result = buildImage(args.config as DeployConfig);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "push_image": {
        const result = pushImage(args.config as DeployConfig);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "deploy": {
        const config = args.config as DeployConfig;
        const results: Record<string, unknown> = {};

        if (!args.skip_build) {
          const buildResult = buildImage(config);
          results.build = buildResult;
          if (!buildResult.success) {
            return { content: [{ type: "text", text: JSON.stringify({ stage: "build", ...results }, null, 2) }], isError: true };
          }
          const pushResult = pushImage(config);
          results.push = pushResult;
          if (!pushResult.success) {
            return { content: [{ type: "text", text: JSON.stringify({ stage: "push", ...results }, null, 2) }], isError: true };
          }
        }

        const deployResult = helmDeploy(config);
        results.deploy = deployResult;

        if (!deployResult.success) {
          return { content: [{ type: "text", text: JSON.stringify({ stage: "deploy", ...results }, null, 2) }], isError: true };
        }

        const health = healthCheck(config);
        results.health = health;

        return { content: [{ type: "text", text: JSON.stringify(results, null, 2) }] };
      }
      case "rollback": {
        const result = helmRollback(args.release_name as string, args.namespace as string, args.revision as number | undefined);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "health_check": {
        const result = healthCheck(args.config as DeployConfig);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "get_pods_status": {
        const pods = getPodsStatus(args.namespace as string, args.label_selector as string | undefined);
        return { content: [{ type: "text", text: JSON.stringify(pods, null, 2) }] };
      }
      case "get_deploy_logs": {
        const containerFlag = args.container ? `-c ${args.container}` : "";
        const result = exec(
          `kubectl logs ${args.pod_name} --namespace ${args.namespace} ${containerFlag} --tail=${args.tail_lines ?? 100}`,
          process.cwd()
        );
        return { content: [{ type: "text", text: result.stdout || result.stderr }] };
      }
      case "get_rollout_status": {
        const result = exec(
          `kubectl rollout status deployment/${args.deployment_name} --namespace ${args.namespace}`,
          process.cwd()
        );
        return { content: [{ type: "text", text: result.stdout + result.stderr }] };
      }
      default:
        return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
    }
  } catch (err) {
    return { content: [{ type: "text", text: `Error: ${(err as Error).message}` }], isError: true };
  }
});

const transport = new StdioServerTransport();
server.connect(transport);