#!/usr/bin/env node
/**
 * Orchestrator MCP Server v4
 * Pipeline coordination: PM → Dev → Lint → Deploy → E2E
 * Auto-fix loop: failure → diagnose → fix → retry (max 3 iterations)
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────── Types ────────────────────────────────────

type TaskStatus = "pending" | "running" | "passed" | "failed" | "blocked" | "cancelled";
type AgentRole = "pm" | "dev" | "qa" | "ops";

interface UserStory {
  id: string;
  title: string;
  description: string;
  acceptance_criteria: string[];
  test_scenarios: TestScenario[];
  priority: "high" | "medium" | "low";
  estimated_complexity: number; // 1-13 fibonacci
}

interface TestScenario {
  id: string;
  name: string;
  steps: string[];
  expected_outcome: string;
}

interface Task {
  id: string;
  title: string;
  agent: AgentRole;
  status: TaskStatus;
  started_at?: string;
  finished_at?: string;
  inputs: Record<string, unknown>;
  outputs?: Record<string, unknown>;
  error?: string;
  fix_iterations: number;
  fix_history: FixIteration[];
  depends_on: string[];
}

interface FixIteration {
  iteration: number;
  timestamp: string;
  failure_reason: string;
  fix_applied: string;
  outcome: "resolved" | "unresolved" | "escalated";
}

interface Pipeline {
  id: string;
  name: string;
  requirement: string;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
  tasks: Task[];
  current_stage: number;
  stages: PipelineStage[];
  final_report?: FinalReport;
}

interface PipelineStage {
  name: string;
  agent: AgentRole;
  status: TaskStatus;
  task_ids: string[];
}

interface FinalReport {
  pipeline_id: string;
  completed_at: string;
  total_duration_ms: number;
  stages_passed: number;
  stages_failed: number;
  user_stories: number;
  test_scenarios: number;
  fix_iterations_total: number;
  outcome: "success" | "partial" | "failure";
  summary: string;
}

// ─────────────────────────── Pipeline Store ────────────────────────────────

class PipelineStore {
  private storePath: string;
  private pipelines: Record<string, Pipeline> = {};

  constructor(projectRoot: string) {
    this.storePath = path.join(projectRoot, ".project-index", "pipelines.json");
    this.load();
  }

  private load(): void {
    if (fs.existsSync(this.storePath)) {
      try {
        this.pipelines = JSON.parse(fs.readFileSync(this.storePath, "utf-8"));
      } catch {}
    }
  }

  private save(): void {
    const dir = path.dirname(this.storePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(this.pipelines, null, 2));
  }

  create(requirement: string): Pipeline {
    const id = `pipeline-${Date.now()}`;
    const now = new Date().toISOString();
    const pipeline: Pipeline = {
      id,
      name: requirement.slice(0, 80),
      requirement,
      status: "pending",
      created_at: now,
      updated_at: now,
      tasks: [],
      current_stage: 0,
      stages: [
        { name: "pm",     agent: "pm",  status: "pending", task_ids: [] },
        { name: "dev",    agent: "dev", status: "pending", task_ids: [] },
        { name: "lint",   agent: "dev", status: "pending", task_ids: [] },
        { name: "deploy", agent: "ops", status: "pending", task_ids: [] },
        { name: "e2e",    agent: "qa",  status: "pending", task_ids: [] },
      ],
    };
    this.pipelines[id] = pipeline;
    this.save();
    return pipeline;
  }

  get(id: string): Pipeline | undefined {
    return this.pipelines[id];
  }

  list(): Pipeline[] {
    return Object.values(this.pipelines).sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  update(pipeline: Pipeline): void {
    pipeline.updated_at = new Date().toISOString();
    this.pipelines[pipeline.id] = pipeline;
    this.save();
  }

  createTask(pipelineId: string, taskDef: Omit<Task, "id" | "fix_iterations" | "fix_history">): Task | null {
    const pipeline = this.pipelines[pipelineId];
    if (!pipeline) return null;

    const task: Task = {
      ...taskDef,
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fix_iterations: 0,
      fix_history: [],
    };
    pipeline.tasks.push(task);
    // Add to appropriate stage
    const stage = pipeline.stages.find(s => s.agent === taskDef.agent);
    if (stage) stage.task_ids.push(task.id);
    this.update(pipeline);
    return task;
  }

  updateTask(pipelineId: string, taskId: string, updates: Partial<Task>): Task | null {
    const pipeline = this.pipelines[pipelineId];
    if (!pipeline) return null;
    const task = pipeline.tasks.find(t => t.id === taskId);
    if (!task) return null;
    Object.assign(task, updates);
    this.update(pipeline);
    return task;
  }

  recordFixIteration(pipelineId: string, taskId: string, iteration: FixIteration): void {
    const pipeline = this.pipelines[pipelineId];
    if (!pipeline) return;
    const task = pipeline.tasks.find(t => t.id === taskId);
    if (!task) return;
    task.fix_iterations++;
    task.fix_history.push(iteration);
    this.update(pipeline);
  }
}

// ─────────────────────────── Requirement Parser ───────────────────────────

/**
 * Parse a raw requirement into User Stories with AC and test scenarios.
 * In production this would call an LLM via the Anthropic API;
 * here we provide the deterministic scaffold that the PM Agent populates.
 */
function parseRequirement(requirement: string): UserStory[] {
  // This is the schema contract. PM Agent fills real content.
  return [
    {
      id: `US-${Date.now()}-1`,
      title: `Implement: ${requirement.slice(0, 60)}`,
      description: requirement,
      acceptance_criteria: [
        "Feature is implemented according to the specification",
        "All existing tests pass",
        "New unit tests cover the added functionality",
        "Lint passes with zero errors",
        "UI/API contract is met",
      ],
      test_scenarios: [
        {
          id: `TS-${Date.now()}-1`,
          name: "Happy path",
          steps: ["Navigate to the feature", "Perform the primary action", "Verify success state"],
          expected_outcome: "Feature works as specified",
        },
        {
          id: `TS-${Date.now()}-2`,
          name: "Error handling",
          steps: ["Navigate to the feature", "Trigger an error condition", "Verify error is handled gracefully"],
          expected_outcome: "Error is displayed clearly; no crash",
        },
      ],
      priority: "high",
      estimated_complexity: 5,
    },
  ];
}

// ──────────────────────────── Fix Diagnostics ─────────────────────────────

interface FailureDiagnosis {
  category: "lint" | "test" | "build" | "deploy" | "runtime" | "unknown";
  root_cause: string;
  suggested_fix: string;
  auto_fixable: boolean;
  affected_files: string[];
}

function diagnoseLintFailure(violations: any[]): FailureDiagnosis {
  const errors = violations.filter(v => v.severity === "error");
  const files = [...new Set(violations.map(v => v.file))];

  if (errors.length === 0) {
    return {
      category: "lint",
      root_cause: "Lint warnings only",
      suggested_fix: "Review warnings; most can be auto-fixed",
      auto_fixable: true,
      affected_files: files,
    };
  }

  const importErrors = errors.filter(v => v.rule?.includes("import") || v.message?.includes("import"));
  if (importErrors.length > 0) {
    return {
      category: "lint",
      root_cause: `Import errors in ${importErrors.length} location(s)`,
      suggested_fix: "Run lint --fix to resolve import ordering; check missing packages",
      auto_fixable: true,
      affected_files: files,
    };
  }

  return {
    category: "lint",
    root_cause: `${errors.length} lint errors across ${files.length} file(s)`,
    suggested_fix: "Run lint --fix for auto-fixable violations; review remaining manually",
    auto_fixable: errors.every(v => v.rule !== "no-undef" && v.rule !== "syntax-error"),
    affected_files: files,
  };
}

function diagnoseTestFailure(failedTests: any[]): FailureDiagnosis {
  const files = [...new Set(failedTests.map(t => t.scenario_id))];
  return {
    category: "test",
    root_cause: `${failedTests.length} test scenario(s) failed`,
    suggested_fix: "Review failure screenshots; fix identified UI/API issues; re-run tests",
    auto_fixable: false,
    affected_files: files,
  };
}

// ─────────────────────────────── MCP Setup ────────────────────────────────

const projectRoot = process.env.PROJECT_ROOT ?? process.cwd();
const maxFixIterations = parseInt(process.env.MAX_FIX_ITERATIONS ?? "3");
const store = new PipelineStore(projectRoot);

const TOOLS: Tool[] = [
  {
    name: "create_pipeline",
    description: "Create a new pipeline from a raw requirement description.",
    inputSchema: {
      type: "object",
      properties: {
        requirement: { type: "string", description: "Raw requirement or feature description" },
      },
      required: ["requirement"],
    },
  },
  {
    name: "create_task",
    description: "Add a task to a pipeline (called by each Agent to register its work).",
    inputSchema: {
      type: "object",
      properties: {
        pipeline_id: { type: "string" },
        title: { type: "string" },
        agent: { type: "string", enum: ["pm", "dev", "qa", "ops"] },
        status: { type: "string", enum: ["pending", "running", "passed", "failed", "blocked"] },
        inputs: { type: "object" },
        depends_on: { type: "array", items: { type: "string" } },
      },
      required: ["pipeline_id", "title", "agent"],
    },
  },
  {
    name: "update_task_status",
    description: "Update a task's status and outputs.",
    inputSchema: {
      type: "object",
      properties: {
        pipeline_id: { type: "string" },
        task_id: { type: "string" },
        status: { type: "string", enum: ["pending", "running", "passed", "failed", "blocked", "cancelled"] },
        outputs: { type: "object" },
        error: { type: "string" },
      },
      required: ["pipeline_id", "task_id", "status"],
    },
  },
  {
    name: "record_fix_iteration",
    description: "Record an auto-fix attempt and its outcome.",
    inputSchema: {
      type: "object",
      properties: {
        pipeline_id: { type: "string" },
        task_id: { type: "string" },
        failure_reason: { type: "string" },
        fix_applied: { type: "string" },
        outcome: { type: "string", enum: ["resolved", "unresolved", "escalated"] },
      },
      required: ["pipeline_id", "task_id", "failure_reason", "fix_applied", "outcome"],
    },
  },
  {
    name: "diagnose_failure",
    description: "Analyze a failure and get a diagnosis with suggested fix.",
    inputSchema: {
      type: "object",
      properties: {
        failure_type: { type: "string", enum: ["lint", "test", "build", "deploy"] },
        failure_data: { type: "object", description: "The raw failure output (violations, failed tests, etc.)" },
      },
      required: ["failure_type", "failure_data"],
    },
  },
  {
    name: "get_pipeline_status",
    description: "Get the full status of a pipeline.",
    inputSchema: {
      type: "object",
      properties: {
        pipeline_id: { type: "string" },
      },
      required: ["pipeline_id"],
    },
  },
  {
    name: "get_task_status",
    description: "Get the status of a specific task.",
    inputSchema: {
      type: "object",
      properties: {
        pipeline_id: { type: "string" },
        task_id: { type: "string" },
      },
      required: ["pipeline_id", "task_id"],
    },
  },
  {
    name: "get_fix_history",
    description: "Get the auto-fix history for a task.",
    inputSchema: {
      type: "object",
      properties: {
        pipeline_id: { type: "string" },
        task_id: { type: "string" },
      },
      required: ["pipeline_id", "task_id"],
    },
  },
  {
    name: "list_pipelines",
    description: "List all pipelines (most recent first).",
    inputSchema: { type: "object", properties: { limit: { type: "number" } } },
  },
  {
    name: "parse_requirement",
    description: "Parse a raw requirement into User Stories with acceptance criteria and test scenarios.",
    inputSchema: {
      type: "object",
      properties: {
        requirement: { type: "string" },
      },
      required: ["requirement"],
    },
  },
  {
    name: "finalize_pipeline",
    description: "Mark a pipeline as complete and generate the final report.",
    inputSchema: {
      type: "object",
      properties: {
        pipeline_id: { type: "string" },
        outcome: { type: "string", enum: ["success", "partial", "failure"] },
        summary: { type: "string" },
      },
      required: ["pipeline_id", "outcome"],
    },
  },
  {
    name: "can_fix",
    description: "Check if a task can still be auto-fixed (under the max iteration limit).",
    inputSchema: {
      type: "object",
      properties: {
        pipeline_id: { type: "string" },
        task_id: { type: "string" },
      },
      required: ["pipeline_id", "task_id"],
    },
  },
];

const server = new Server(
  { name: "orchestrator", version: "4.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    switch (name) {
      case "create_pipeline": {
        const pipeline = store.create(args.requirement as string);
        return { content: [{ type: "text", text: JSON.stringify(pipeline, null, 2) }] };
      }
      case "create_task": {
        const task = store.createTask(args.pipeline_id as string, {
          title: args.title as string,
          agent: args.agent as AgentRole,
          status: (args.status as TaskStatus) ?? "pending",
          inputs: (args.inputs as Record<string, unknown>) ?? {},
          depends_on: (args.depends_on as string[]) ?? [],
        });
        if (!task) return { content: [{ type: "text", text: "Pipeline not found" }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify(task, null, 2) }] };
      }
      case "update_task_status": {
        const task = store.updateTask(args.pipeline_id as string, args.task_id as string, {
          status: args.status as TaskStatus,
          outputs: args.outputs as Record<string, unknown> | undefined,
          error: args.error as string | undefined,
          finished_at: ["passed", "failed", "cancelled"].includes(args.status as string) ? new Date().toISOString() : undefined,
          started_at: args.status === "running" ? new Date().toISOString() : undefined,
        });
        if (!task) return { content: [{ type: "text", text: "Task or pipeline not found" }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify(task, null, 2) }] };
      }
      case "record_fix_iteration": {
        store.recordFixIteration(args.pipeline_id as string, args.task_id as string, {
          iteration: 0, // store increments
          timestamp: new Date().toISOString(),
          failure_reason: args.failure_reason as string,
          fix_applied: args.fix_applied as string,
          outcome: args.outcome as FixIteration["outcome"],
        });
        return { content: [{ type: "text", text: "Fix iteration recorded" }] };
      }
      case "diagnose_failure": {
        const type = args.failure_type as string;
        const data = args.failure_data as any;
        let diagnosis: FailureDiagnosis;

        if (type === "lint") {
          diagnosis = diagnoseLintFailure(data.violations ?? []);
        } else if (type === "test") {
          diagnosis = diagnoseTestFailure(data.failed_results ?? []);
        } else {
          diagnosis = {
            category: type as any,
            root_cause: `${type} failure`,
            suggested_fix: "Review logs and fix the underlying issue",
            auto_fixable: false,
            affected_files: [],
          };
        }
        return { content: [{ type: "text", text: JSON.stringify(diagnosis, null, 2) }] };
      }
      case "get_pipeline_status": {
        const pipeline = store.get(args.pipeline_id as string);
        if (!pipeline) return { content: [{ type: "text", text: "Pipeline not found" }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify(pipeline, null, 2) }] };
      }
      case "get_task_status": {
        const pipeline = store.get(args.pipeline_id as string);
        if (!pipeline) return { content: [{ type: "text", text: "Pipeline not found" }], isError: true };
        const task = pipeline.tasks.find(t => t.id === args.task_id as string);
        if (!task) return { content: [{ type: "text", text: "Task not found" }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify(task, null, 2) }] };
      }
      case "get_fix_history": {
        const pipeline = store.get(args.pipeline_id as string);
        if (!pipeline) return { content: [{ type: "text", text: "Pipeline not found" }], isError: true };
        const task = pipeline.tasks.find(t => t.id === args.task_id as string);
        if (!task) return { content: [{ type: "text", text: "Task not found" }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify({ iterations: task.fix_iterations, history: task.fix_history, max_allowed: maxFixIterations }, null, 2) }] };
      }
      case "list_pipelines": {
        const limit = (args.limit as number) ?? 10;
        const pipelines = store.list().slice(0, limit);
        return { content: [{ type: "text", text: JSON.stringify(pipelines.map(p => ({ id: p.id, name: p.name, status: p.status, created_at: p.created_at, stages: p.stages.map(s => ({ name: s.name, status: s.status })) })), null, 2) }] };
      }
      case "parse_requirement": {
        const stories = parseRequirement(args.requirement as string);
        return { content: [{ type: "text", text: JSON.stringify(stories, null, 2) }] };
      }
      case "finalize_pipeline": {
        const pipeline = store.get(args.pipeline_id as string);
        if (!pipeline) return { content: [{ type: "text", text: "Pipeline not found" }], isError: true };

        const totalFixIterations = pipeline.tasks.reduce((sum, t) => sum + t.fix_iterations, 0);
        const passedStages = pipeline.stages.filter(s => s.status === "passed").length;
        const failedStages = pipeline.stages.filter(s => s.status === "failed").length;
        const startTime = new Date(pipeline.created_at).getTime();
        const endTime = Date.now();

        const report: FinalReport = {
          pipeline_id: pipeline.id,
          completed_at: new Date().toISOString(),
          total_duration_ms: endTime - startTime,
          stages_passed: passedStages,
          stages_failed: failedStages,
          user_stories: pipeline.tasks.filter(t => t.agent === "pm").length,
          test_scenarios: pipeline.tasks.filter(t => t.agent === "qa").length,
          fix_iterations_total: totalFixIterations,
          outcome: args.outcome as FinalReport["outcome"],
          summary: (args.summary as string) ?? `Pipeline ${args.outcome}: ${passedStages}/${pipeline.stages.length} stages passed`,
        };

        pipeline.status = args.outcome === "success" ? "passed" : args.outcome === "failure" ? "failed" : "passed";
        pipeline.final_report = report;
        store.update(pipeline);

        return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
      }
      case "can_fix": {
        const pipeline = store.get(args.pipeline_id as string);
        if (!pipeline) return { content: [{ type: "text", text: JSON.stringify({ can_fix: false, reason: "Pipeline not found" }) }] };
        const task = pipeline.tasks.find(t => t.id === args.task_id as string);
        if (!task) return { content: [{ type: "text", text: JSON.stringify({ can_fix: false, reason: "Task not found" }) }] };
        const canFix = task.fix_iterations < maxFixIterations;
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              can_fix: canFix,
              iterations_used: task.fix_iterations,
              iterations_remaining: maxFixIterations - task.fix_iterations,
              max_iterations: maxFixIterations,
              reason: canFix ? `${maxFixIterations - task.fix_iterations} iterations remaining` : "Max fix iterations reached — escalate to human",
            }, null, 2)
          }]
        };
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