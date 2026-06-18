/**
 * Orchestrator Module v4
 * Pipeline coordination, task state management, auto-fix loop control.
 */

import * as fs    from "fs";
import * as path  from "path";
import { Logger } from "../utils/logger.js";

const log = new Logger("orchestrator");

// ─────────────────────────────── Types ────────────────────────────────────

export type TaskStatus = "pending" | "running" | "passed" | "failed" | "blocked" | "cancelled";
export type AgentRole  = "pm" | "dev" | "qa" | "ops";

export interface FixIteration {
  iteration:      number;
  timestamp:      string;
  failure_reason: string;
  fix_applied:    string;
  outcome:        "resolved" | "unresolved" | "escalated";
}

export interface Task {
  id:           string;
  title:        string;
  agent:        AgentRole;
  status:       TaskStatus;
  started_at?:  string;
  finished_at?: string;
  inputs:       Record<string, unknown>;
  outputs?:     Record<string, unknown>;
  error?:       string;
  fix_iterations: number;
  fix_history:  FixIteration[];
  depends_on:   string[];
}

export interface PipelineStage {
  name:     string;
  agent:    AgentRole;
  status:   TaskStatus;
  task_ids: string[];
}

export interface Pipeline {
  id:            string;
  name:          string;
  requirement:   string;
  status:        TaskStatus;
  created_at:    string;
  updated_at:    string;
  tasks:         Task[];
  current_stage: number;
  stages:        PipelineStage[];
  final_report?: FinalReport;
}

export interface FinalReport {
  pipeline_id:          string;
  completed_at:         string;
  total_duration_ms:    number;
  stages_passed:        number;
  stages_failed:        number;
  fix_iterations_total: number;
  outcome:              "success" | "partial" | "failure";
  summary:              string;
}

export interface FailureDiagnosis {
  category:       "lint" | "test" | "build" | "deploy" | "runtime" | "unknown";
  root_cause:     string;
  suggested_fix:  string;
  auto_fixable:   boolean;
  affected_files: string[];
}

// ─────────────────────────── Pipeline Store ───────────────────────────────

export class PipelineStore {
  private readonly storePath: string;
  private data: Record<string, Pipeline> = {};

  constructor(indexDir: string) {
    this.storePath = path.join(indexDir, "pipelines.json");
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.storePath)) return;
    try {
      this.data = JSON.parse(fs.readFileSync(this.storePath, "utf-8")) as Record<string, Pipeline>;
    } catch (err) {
      log.warn("corrupt pipelines.json, starting fresh", err);
      this.data = {};
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(this.data, null, 2));
  }

  private generateId(prefix: string): string {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  }

  // ── Pipeline CRUD ────────────────────────────────────────────────────────

  create(requirement: string): Pipeline {
    const id  = this.generateId("pipeline");
    const now = new Date().toISOString();

    const pipeline: Pipeline = {
      id,
      name:          requirement.slice(0, 80),
      requirement,
      status:        "pending",
      created_at:    now,
      updated_at:    now,
      tasks:         [],
      current_stage: 0,
      stages: [
        { name: "pm",     agent: "pm",  status: "pending", task_ids: [] },
        { name: "dev",    agent: "dev", status: "pending", task_ids: [] },
        { name: "lint",   agent: "dev", status: "pending", task_ids: [] },
        { name: "deploy", agent: "ops", status: "pending", task_ids: [] },
        { name: "e2e",    agent: "qa",  status: "pending", task_ids: [] },
      ],
    };

    this.data[id] = pipeline;
    this.persist();
    log.info("pipeline created", { id, name: pipeline.name });
    return pipeline;
  }

  get(id: string): Pipeline | undefined {
    return this.data[id];
  }

  // Slim summary — what Agent needs 95% of the time
  getSummary(id: string): {
    id: string; name: string; status: string;
    stages: Array<{ name: string; status: string; tasks: number }>;
    fix_iterations_total: number;
  } | undefined {
    const p = this.data[id];
    if (!p) return undefined;
    return {
      id:     p.id,
      name:   p.name,
      status: p.status,
      stages: p.stages.map(s => ({ name: s.name, status: s.status, tasks: s.task_ids.length })),
      fix_iterations_total: p.tasks.reduce((n, t) => n + t.fix_iterations, 0),
    };
  }

  list(limit = 10): Array<{ id: string; name: string; status: string; created_at: string; stages: Array<{ name: string; status: string }> }> {
    return Object.values(this.data)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map(p => ({ id: p.id, name: p.name, status: p.status, created_at: p.created_at, stages: p.stages.map(s => ({ name: s.name, status: s.status })) }));
  }

  listFull(limit = 10): Pipeline[] {
    return Object.values(this.data)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }

  update(pipeline: Pipeline): void {
    pipeline.updated_at   = new Date().toISOString();
    this.data[pipeline.id] = pipeline;
    this.persist();
  }

  // ── Task CRUD ────────────────────────────────────────────────────────────

  createTask(
    pipelineId: string,
    def: Omit<Task, "id" | "fix_iterations" | "fix_history">,
  ): Task | null {
    const pipeline = this.data[pipelineId];
    if (!pipeline) return null;

    const task: Task = {
      ...def,
      id:             this.generateId("task"),
      fix_iterations: 0,
      fix_history:    [],
    };

    pipeline.tasks.push(task);

    const stage = pipeline.stages.find(s => s.agent === def.agent);
    stage?.task_ids.push(task.id);

    this.update(pipeline);
    log.debug("task created", { task_id: task.id, agent: def.agent, pipeline: pipelineId });
    return task;
  }

  updateTask(pipelineId: string, taskId: string, updates: Partial<Task>): Task | null {
    const pipeline = this.data[pipelineId];
    if (!pipeline) return null;

    const task = pipeline.tasks.find(t => t.id === taskId);
    if (!task) return null;

    Object.assign(task, updates);
    this.update(pipeline);
    log.debug("task updated", { task_id: taskId, status: updates.status });
    return task;
  }

  recordFix(
    pipelineId: string,
    taskId:     string,
    iteration:  Omit<FixIteration, "iteration">,
  ): void {
    const pipeline = this.data[pipelineId];
    if (!pipeline) return;

    const task = pipeline.tasks.find(t => t.id === taskId);
    if (!task) return;

    task.fix_iterations++;
    task.fix_history.push({ ...iteration, iteration: task.fix_iterations });
    this.update(pipeline);
    log.info("fix iteration recorded", { task_id: taskId, iteration: task.fix_iterations, outcome: iteration.outcome });
  }

  finalize(
    pipelineId: string,
    outcome:    FinalReport["outcome"],
    summary?:   string,
  ): FinalReport | null {
    const pipeline = this.data[pipelineId];
    if (!pipeline) return null;

    const now          = new Date().toISOString();
    const totalFix     = pipeline.tasks.reduce((s, t) => s + t.fix_iterations, 0);
    const passedStages = pipeline.stages.filter(s => s.status === "passed").length;
    const failedStages = pipeline.stages.filter(s => s.status === "failed").length;

    const report: FinalReport = {
      pipeline_id:          pipelineId,
      completed_at:         now,
      total_duration_ms:    Date.now() - new Date(pipeline.created_at).getTime(),
      stages_passed:        passedStages,
      stages_failed:        failedStages,
      fix_iterations_total: totalFix,
      outcome,
      summary: summary ?? `Pipeline ${outcome}: ${passedStages}/${pipeline.stages.length} stages passed`,
    };

    pipeline.status       = outcome === "success" ? "passed" : "failed";
    pipeline.final_report = report;
    this.update(pipeline);

    log.info("pipeline finalized", { id: pipelineId, outcome, passedStages });
    return report;
  }

  canFix(pipelineId: string, taskId: string, maxIterations: number): {
    can_fix:             boolean;
    iterations_used:     number;
    iterations_remaining:number;
    max_iterations:      number;
    reason:              string;
  } {
    const pipeline = this.data[pipelineId];
    const task     = pipeline?.tasks.find(t => t.id === taskId);

    if (!pipeline || !task) {
      return { can_fix: false, iterations_used: 0, iterations_remaining: 0, max_iterations: maxIterations, reason: "Pipeline or task not found" };
    }

    const canFix   = task.fix_iterations < maxIterations;
    const remaining = maxIterations - task.fix_iterations;

    return {
      can_fix:              canFix,
      iterations_used:      task.fix_iterations,
      iterations_remaining: remaining,
      max_iterations:       maxIterations,
      reason: canFix
        ? `${remaining} iteration(s) remaining`
        : "Max iterations reached — escalate to human",
    };
  }
}

// ─────────────────────────── Failure Diagnosis ────────────────────────────

interface LintViolationInput {
  severity?: string;
  level?:    string;
  rule?:     string;
  message?:  string;
  file?:     string;
}

interface TestResultInput {
  scenario_id?: string;
  status?:      string;
}

export function diagnoseFailure(
  type: "lint" | "test" | "build" | "deploy",
  data: Record<string, unknown>,
): FailureDiagnosis {
  switch (type) {
    case "lint": {
      const violations = (data["violations"] ?? []) as LintViolationInput[];
      const errors     = violations.filter(v => v.severity === "error" || v.level === "error");
      const files      = [...new Set(violations.map(v => v.file ?? "unknown"))] as string[];

      if (errors.length === 0) {
        return { category: "lint", root_cause: "Lint warnings only — no blocking errors", suggested_fix: "Review warnings; many can be auto-fixed with lint --fix", auto_fixable: true, affected_files: files };
      }

      const importErrors = errors.filter(v => v.rule?.includes("import") || v.message?.includes("import"));
      if (importErrors.length > 0) {
        return { category: "lint", root_cause: `Import errors in ${importErrors.length} location(s)`, suggested_fix: "Run lint --fix to resolve import ordering; check for missing packages", auto_fixable: true, affected_files: files };
      }

      const hasUndef  = errors.some(v => v.rule === "no-undef");
      const hasSyntax = errors.some(v => v.rule === "syntax-error" || v.message?.includes("SyntaxError"));

      return {
        category:     "lint",
        root_cause:   `${errors.length} lint error(s) across ${files.length} file(s)`,
        suggested_fix:"Run lint --fix for auto-fixable violations; fix syntax/undefined errors manually",
        auto_fixable: !hasUndef && !hasSyntax,
        affected_files: files,
      };
    }

    case "test": {
      const failed = (data["failed_results"] ?? data["results"] ?? []) as TestResultInput[];
      const failedIds = failed.filter(t => t.status === "failed" || t.status === "error").map(t => t.scenario_id ?? "unknown");
      return {
        category:      "test",
        root_cause:    `${failedIds.length} scenario(s) failed`,
        suggested_fix: "Review failure screenshots in .test-reports/; fix identified UI/API issues; re-run tests",
        auto_fixable:  false,
        affected_files:failedIds,
      };
    }

    case "build":
      return { category: "build", root_cause: "Docker build failed", suggested_fix: "Check Dockerfile syntax, base image availability, and build args", auto_fixable: false, affected_files: [] };

    case "deploy":
      return { category: "deploy", root_cause: "Helm deploy failed", suggested_fix: "Check helm chart values, K8s cluster connectivity, and image availability", auto_fixable: false, affected_files: [] };

    default:
      return { category: "unknown", root_cause: "Unknown failure", suggested_fix: "Review logs", auto_fixable: false, affected_files: [] };
  }
}
