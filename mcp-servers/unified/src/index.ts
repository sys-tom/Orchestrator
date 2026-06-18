#!/usr/bin/env node
/**
 * Unified MCP Server v4.1 — modular rewrite
 * See individual files in src/modules/ and src/utils/ for implementation.
 */

import { Server }               from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import * as fs   from "fs";
import * as path from "path";

import { rootLogger }                            from "./utils/logger.js";
import { Validator, McpValidationError }         from "./utils/validator.js";
import { exec }                                  from "./utils/executor.js";
import { CodeIndexer }                           from "./modules/code-index.js";
import { lintFiles, LINT_PROFILES }              from "./modules/lint.js";
import { runTests, takeScreenshot, type TestScenario } from "./modules/e2e-testing.js";
import { buildImage, pushImage, fullDeploy, helmRollback, healthCheck, getPodsStatus, type DeployConfig } from "./modules/deploy.js";
import { PipelineStore, diagnoseFailure }        from "./modules/orchestrator.js";
import { SkillLoader }                           from "./modules/skill-loader.js";

const log = rootLogger.child("server");

// ── Env ───────────────────────────────────────────────────────────────────
const PROJECT_ROOT       = process.env["PROJECT_ROOT"]       ?? process.cwd();
const INDEX_DIR          = process.env["INDEX_DIR"]          ?? path.join(PROJECT_ROOT, ".project-index");
const REPORT_DIR         = process.env["REPORT_DIR"]         ?? path.join(PROJECT_ROOT, ".test-reports");
const MAX_FIX_ITERATIONS = parseInt(process.env["MAX_FIX_ITERATIONS"] ?? "3", 10);

// ── Modules ───────────────────────────────────────────────────────────────
const indexer     = new CodeIndexer(PROJECT_ROOT, INDEX_DIR);
const pipelineDB  = new PipelineStore(INDEX_DIR);
const skillLoader = new SkillLoader(PROJECT_ROOT);

log.info("server starting", { PROJECT_ROOT, tools_count: 45 });

// ── Tools ─────────────────────────────────────────────────────────────────
const TOOLS: Tool[] = [
  // skill-loader
  { name:"skill_get_kernel",   description:"Return KERNEL.md — universal rules every Agent session loads first. ~43 lines.",                               inputSchema:{ type:"object", properties:{} } },
  { name:"skill_bootstrap",    description:"STARTUP TOOL: one call returns role_card + load recommendation + profile list. Replaces get_meta+skill_recommend+skill_get_role. Call this first.",  inputSchema:{ type:"object", properties:{ role:{ type:"string", enum:["pm","dev","ops","qa"] }, complexity:{ type:"string", enum:["simple","complex"], default:"simple" } }, required:["role"] } },
  { name:"skill_get_role",     description:"Return role card only. Use skill_bootstrap instead for startup.",                                               inputSchema:{ type:"object", properties:{ role:{ type:"string", enum:["pm","dev","ops","qa"] } }, required:["role"] } },
  { name:"skill_get_profile",  description:"Return language profile. tier='min'(~8 lines,default) or 'full'(~150 lines).",                                 inputSchema:{ type:"object", properties:{ language:{ type:"string" }, tier:{ type:"string", enum:["min","full"] } }, required:["language"] } },
  { name:"skill_list",         description:"List available skills with token estimates. Returns slim summary only.",                                         inputSchema:{ type:"object", properties:{} } },
  { name:"skill_recommend",    description:"Get load recommendation for role+languages.",                                                                   inputSchema:{ type:"object", properties:{ role:{ type:"string", enum:["pm","dev","ops","qa"] }, languages:{ type:"array", items:{ type:"string" } }, complexity:{ type:"string", enum:["simple","complex"] } }, required:["role"] } },
  // code-index
  { name:"detect_stacks",       description:"Scan project stacks. Returns {primary_backend,primary_frontend,stacks[]} — 3 fields, ~30 tokens.",             inputSchema:{ type:"object", properties:{ root_dir:{ type:"string" } } } },
  { name:"get_meta",            description:"SLIM: {primary_backend,primary_frontend,stacks[]}. Use before picking a profile. ~30 tokens.",                 inputSchema:{ type:"object", properties:{} } },
  { name:"get_full_meta",       description:"Full meta with all profiles/paths. Only when you need the complete picture.",                                   inputSchema:{ type:"object", properties:{} } },
  { name:"index_file",          description:"Index/re-index a single file. Call after every file change.",                                                   inputSchema:{ type:"object", properties:{ path:{ type:"string" } }, required:["path"] } },
  { name:"sync_index",          description:"Sync index with disk: auto-adds new files, removes deleted files, updates changed files. Call at task start to fix any drift.",  inputSchema:{ type:"object", properties:{ root_dir:{ type:"string" } } } },
  { name:"index_all",           description:"Full project re-index. Prefer sync_index for incremental updates — index_all is slower.",                                        inputSchema:{ type:"object", properties:{ root_dir:{ type:"string" } } } },
  { name:"query_index",         description:"SLIM: returns [{path,language,module_role,line_count,score}] only. Call BEFORE reading any file. Default limit=10.",  inputSchema:{ type:"object", properties:{ query:{ type:"string" }, limit:{ type:"number" } }, required:["query"] } },
  { name:"get_context",         description:"PRE-CODING QUERY: {exports,api_endpoints,imported_by} for one file in ~100 tokens. Replaces get_file_summary+find_usages.", inputSchema:{ type:"object", properties:{ path:{ type:"string" } }, required:["path"] } },
  { name:"get_file_summary",    description:"File summary. Specify fields=[exports|imports|api_endpoints|extras|history] to get only what you need.",        inputSchema:{ type:"object", properties:{ path:{ type:"string" }, fields:{ type:"array", items:{ type:"string", enum:["exports","imports","api_endpoints","extras","history"] } } }, required:["path"] } },
  { name:"search_symbol",       description:"Find files exporting a given symbol name.",                                                                     inputSchema:{ type:"object", properties:{ symbol:{ type:"string" } }, required:["symbol"] } },
  { name:"get_dependency_graph",description:"Full file import graph. Use for architecture analysis only — large response.",                                   inputSchema:{ type:"object", properties:{} } },
  { name:"remove_file",         description:"Remove deleted file from index immediately after deletion.",                                                    inputSchema:{ type:"object", properties:{ path:{ type:"string" } }, required:["path"] } },
  { name:"list_exports",        description:"List exported symbols filtered by language and/or kind.",                                                       inputSchema:{ type:"object", properties:{ language:{ type:"string" }, kind:{ type:"string", enum:["function","class","constant","all"] } } } },
  { name:"find_usages",         description:"Find files importing a module. Prefer get_context which includes this in one call.",                            inputSchema:{ type:"object", properties:{ module:{ type:"string" } }, required:["module"] } },
  // lint
  { name:"lint_check",          description:"Lint files list. Auto-detects language. fix=true for auto-repair.",                                             inputSchema:{ type:"object", properties:{ paths:{ type:"array", items:{ type:"string" } }, fix:{ type:"boolean" }, language:{ type:"string" } }, required:["paths"] } },
  { name:"lint_check_file",     description:"Lint single file. fix=true for auto-repair.",                                                                   inputSchema:{ type:"object", properties:{ path:{ type:"string" }, fix:{ type:"boolean" } }, required:["path"] } },
  { name:"lint_get_profile",    description:"Get lint tool config for a language.",                                                                          inputSchema:{ type:"object", properties:{ language:{ type:"string" } }, required:["language"] } },
  { name:"lint_list_supported", description:"List supported languages and their lint tools.",                                                                inputSchema:{ type:"object", properties:{} } },
  // e2e-testing
  { name:"run_tests",           description:"Run E2E scenarios via Playwright Chromium.",                                                                    inputSchema:{ type:"object", properties:{ base_url:{ type:"string" }, scenarios:{ type:"array" }, timeout_ms:{ type:"number" } }, required:["base_url","scenarios"] } },
  { name:"take_screenshot",     description:"Full-page screenshot of a URL. Use on test failure.",                                                           inputSchema:{ type:"object", properties:{ url:{ type:"string" }, output_path:{ type:"string" }, full_page:{ type:"boolean" } }, required:["url"] } },
  { name:"get_report",          description:"Get test report by run_id, or latest if omitted.",                                                              inputSchema:{ type:"object", properties:{ run_id:{ type:"string" } } } },
  { name:"get_coverage",        description:"Coverage summary {score,passed,failed,total} from last run.",                                                   inputSchema:{ type:"object", properties:{} } },
  { name:"list_scenarios",      description:"Read test_scenarios from handoff.json.",                                                                        inputSchema:{ type:"object", properties:{ handoff_path:{ type:"string" } } } },
  // deploy
  { name:"build_image",         description:"Build Docker image.",                                                                                           inputSchema:{ type:"object", properties:{ config:{ type:"object" } }, required:["config"] } },
  { name:"push_image",          description:"Push Docker image to registry.",                                                                                inputSchema:{ type:"object", properties:{ config:{ type:"object" } }, required:["config"] } },
  { name:"deploy",              description:"Full deploy: build→push→helm upgrade→health check.",                                                            inputSchema:{ type:"object", properties:{ config:{ type:"object" }, skip_build:{ type:"boolean" } }, required:["config"] } },
  { name:"rollback",            description:"Roll back Helm release.",                                                                                       inputSchema:{ type:"object", properties:{ release_name:{ type:"string" }, namespace:{ type:"string" }, revision:{ type:"number" } }, required:["release_name","namespace"] } },
  { name:"health_check",        description:"Check pod readiness and service URL.",                                                                          inputSchema:{ type:"object", properties:{ config:{ type:"object" } }, required:["config"] } },
  { name:"get_pods_status",     description:"Pod statuses in a namespace.",                                                                                  inputSchema:{ type:"object", properties:{ namespace:{ type:"string" }, label_selector:{ type:"string" } }, required:["namespace"] } },
  { name:"get_deploy_logs",     description:"Fetch pod logs.",                                                                                               inputSchema:{ type:"object", properties:{ namespace:{ type:"string" }, pod_name:{ type:"string" }, container:{ type:"string" }, tail_lines:{ type:"number" } }, required:["namespace","pod_name"] } },
  { name:"get_rollout_status",  description:"Kubernetes Deployment rollout status.",                                                                         inputSchema:{ type:"object", properties:{ deployment_name:{ type:"string" }, namespace:{ type:"string" } }, required:["deployment_name","namespace"] } },
  // orchestrator
  { name:"create_pipeline",     description:"Create pipeline from requirement.",                                                                             inputSchema:{ type:"object", properties:{ requirement:{ type:"string" } }, required:["requirement"] } },
  { name:"create_task",         description:"Add task to pipeline.",                                                                                         inputSchema:{ type:"object", properties:{ pipeline_id:{ type:"string" }, title:{ type:"string" }, agent:{ type:"string", enum:["pm","dev","qa","ops"] }, status:{ type:"string" }, inputs:{ type:"object" }, depends_on:{ type:"array" } }, required:["pipeline_id","title","agent"] } },
  { name:"update_task_status",  description:"Update task status.",                                                                                           inputSchema:{ type:"object", properties:{ pipeline_id:{ type:"string" }, task_id:{ type:"string" }, status:{ type:"string", enum:["pending","running","passed","failed","blocked","cancelled"] }, outputs:{ type:"object" }, error:{ type:"string" } }, required:["pipeline_id","task_id","status"] } },
  { name:"record_fix_iteration",description:"Record auto-fix attempt.",                                                                                      inputSchema:{ type:"object", properties:{ pipeline_id:{ type:"string" }, task_id:{ type:"string" }, failure_reason:{ type:"string" }, fix_applied:{ type:"string" }, outcome:{ type:"string", enum:["resolved","unresolved","escalated"] } }, required:["pipeline_id","task_id","failure_reason","fix_applied","outcome"] } },
  { name:"diagnose_failure",    description:"Analyze lint/test/build/deploy failure. Returns root cause + fix suggestion.",                                  inputSchema:{ type:"object", properties:{ failure_type:{ type:"string", enum:["lint","test","build","deploy"] }, failure_data:{ type:"object" } }, required:["failure_type","failure_data"] } },
  { name:"get_pipeline_status", description:"SLIM: stage names+status only (~60 tokens). Add verbose=true for full task details.",                           inputSchema:{ type:"object", properties:{ pipeline_id:{ type:"string" }, verbose:{ type:"boolean", description:"true = include all task details" } }, required:["pipeline_id"] } },
  { name:"get_task_status",     description:"Status and outputs of one task.",                                                                               inputSchema:{ type:"object", properties:{ pipeline_id:{ type:"string" }, task_id:{ type:"string" } }, required:["pipeline_id","task_id"] } },
  { name:"get_fix_history",     description:"Fix iteration history + iterations remaining.",                                                                 inputSchema:{ type:"object", properties:{ pipeline_id:{ type:"string" }, task_id:{ type:"string" } }, required:["pipeline_id","task_id"] } },
  { name:"can_fix",             description:"Can this task still auto-fix? Returns {can_fix,remaining}.",                                                    inputSchema:{ type:"object", properties:{ pipeline_id:{ type:"string" }, task_id:{ type:"string" } }, required:["pipeline_id","task_id"] } },
  { name:"list_pipelines",      description:"SLIM: [{id,name,status,stages[]}] list. ~60 tokens per pipeline.",                                              inputSchema:{ type:"object", properties:{ limit:{ type:"number" } } } },
  { name:"finalize_pipeline",   description:"Mark pipeline complete, generate final report.",                                                                inputSchema:{ type:"object", properties:{ pipeline_id:{ type:"string" }, outcome:{ type:"string", enum:["success","partial","failure"] }, summary:{ type:"string" } }, required:["pipeline_id","outcome"] } },
];

// ── Response helpers ───────────────────────────────────────────────────────
const ok   = (d: unknown) => ({ content:[{ type:"text" as const, text:JSON.stringify(d,null,2) }] });
const fail = (m: string)  => ({ content:[{ type:"text" as const, text:m }], isError:true });

// ── Handler ────────────────────────────────────────────────────────────────
const server = new Server({ name:"orchestrator-unified", version:"4.1.0" }, { capabilities:{ tools:{} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools:TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: raw = {} } = req.params;
  const args = raw as Record<string,unknown>;
  const v    = new Validator(name, args);
  try {
    switch (name) {
      // skill-loader
      case "skill_get_kernel":  { const r=skillLoader.getKernel();  return r ? ok({content:r.content,meta:r.meta}) : fail("KERNEL.md not found. Set SKILL_ROOT env var to the Orchestrator/skills directory."); }
      case "skill_bootstrap": {
        const role       = v.requireEnum("role",["pm","dev","ops","qa"] as const);
        const complexity = v.optionalString("complexity","simple") as "simple"|"complex";
        // Get meta first (tiny call, needed for language detection)
        const meta = indexer.getMeta();
        const result = skillLoader.bootstrap(role, meta, complexity);
        if (!result) return fail(`Role card not found for: ${role}`);
        // Also load KERNEL and return it inline — saves Agent one more round-trip
        const kernel = skillLoader.getKernel();
        return ok({ kernel: kernel?.content, ...result, meta });
      }
      case "skill_get_role":    { const r=skillLoader.getRole(v.requireEnum("role",["pm","dev","ops","qa"] as const)); return r ? ok({content:r.content,meta:r.meta}) : fail(`Role card not found: ${args["role"]}`); }
      case "skill_get_profile": { const r=skillLoader.getProfile(v.requireString("language"), (v.optionalString("tier","min")) as "min"|"full"); return r ? ok({content:r.content,meta:r.meta,tier:r.tier}) : fail(`Profile not found: ${args["language"]}`); }
      case "skill_list":        return ok(skillLoader.listSlim());
      case "skill_recommend":   return ok(skillLoader.recommend(v.requireEnum("role",["pm","dev","ops","qa"] as const), v.optionalStringArray("languages"), v.optionalString("complexity","simple") as "simple"|"complex"));
      // code-index
      case "detect_stacks":        return ok(indexer.detectStacks(v.optionalString("root_dir",PROJECT_ROOT)));
      case "get_meta":             return ok(indexer.getMeta());
      case "get_full_meta":        return ok(indexer.getFullMeta());
      case "index_file":           { const r=indexer.indexFile(v.requireString("path")); return r ? ok(r) : fail(`Failed to index: ${args["path"]}`); }
      case "sync_index":           return ok(indexer.syncIndex(v.optionalString("root_dir", PROJECT_ROOT)));
      case "index_all":            return ok(indexer.indexAll(v.optionalString("root_dir",PROJECT_ROOT)));
      case "query_index":          return ok(indexer.queryIndex(v.requireString("query"), v.optionalNumber("limit",10)));
      case "search_symbol":        return ok(indexer.searchSymbol(v.requireString("symbol")));
      case "get_dependency_graph": return ok(indexer.getDependencyGraph());
      case "get_file_summary":     { const fields=(args["fields"] as string[]|undefined)??[]; const r=indexer.getFileSummary(v.requireString("path"),fields as ("exports"|"imports"|"api_endpoints"|"extras"|"history")[]); return r ? ok(r) : fail(`Not indexed: ${args["path"]}. Run index_file first.`); }
      case "get_context":          { const r=indexer.getContext(v.requireString("path")); return r ? ok(r) : fail(`Not indexed: ${args["path"]}. Run index_file first.`); }
      case "remove_file":          { indexer.removeFile(v.requireString("path")); return ok({removed:args["path"],status:"ok"}); }
      case "list_exports":         return ok(indexer.listExports(args["language"] as string|undefined, args["kind"] as string|undefined));
      case "find_usages":          return ok(indexer.findUsages(v.requireString("module")));
      // lint
      case "lint_check":           return ok(await lintFiles(v.requireStringArray("paths"), v.optionalBoolean("fix",false), args["language"] as string|undefined, PROJECT_ROOT));
      case "lint_check_file":      return ok(await lintFiles([v.requireString("path")], v.optionalBoolean("fix",false), undefined, PROJECT_ROOT));
      case "lint_get_profile":     { const e=Object.entries(LINT_PROFILES).find(([,p])=>p.language===v.requireString("language")); return e ? ok({profile_name:e[0],...e[1]}) : fail(`No lint profile for: ${args["language"]}`); }
      case "lint_list_supported":  return ok(Object.entries(LINT_PROFILES).map(([n,p])=>({profile:n,language:p.language,extensions:p.extensions,tools:p.tools.map(t=>t.name)})));
      // e2e
      case "run_tests":            return ok(await runTests(args["scenarios"] as TestScenario[], v.requireString("base_url"), REPORT_DIR, v.optionalNumber("timeout_ms",120_000)));
      case "take_screenshot":      return ok(await takeScreenshot(v.requireString("url"), v.optionalString("output_path",path.join(REPORT_DIR,`screenshot-${Date.now()}.png`)), v.optionalBoolean("full_page",true)));
      case "get_report": {
        const runId = args["run_id"] as string|undefined;
        const rp = runId ? path.join(REPORT_DIR,`report-${runId}.json`) : (()=>{ const f=fs.existsSync(REPORT_DIR)?fs.readdirSync(REPORT_DIR).filter(f=>f.startsWith("report-")).sort().reverse():[]; return f[0]?path.join(REPORT_DIR,f[0]):null; })();
        if (!rp||!fs.existsSync(rp)) return fail("No test report found.");
        return ok(JSON.parse(fs.readFileSync(rp,"utf-8")));
      }
      case "get_coverage": {
        const f=fs.existsSync(REPORT_DIR)?fs.readdirSync(REPORT_DIR).filter(f=>f.startsWith("report-")).sort().reverse():[];
        if (!f[0]) return fail("No reports found. Run run_tests first.");
        const r=JSON.parse(fs.readFileSync(path.join(REPORT_DIR,f[0]),"utf-8")) as {run_id:string;coverage_score:number;passed:number;failed:number;total_scenarios:number;pages_tested:string[]};
        return ok({run_id:r.run_id,coverage_score:r.coverage_score,passed:r.passed,failed:r.failed,total:r.total_scenarios,pages_tested:r.pages_tested});
      }
      case "list_scenarios": {
        const hp=v.optionalString("handoff_path",path.join(PROJECT_ROOT,"handoff.json"));
        if (!fs.existsSync(hp)) return fail(`handoff.json not found: ${hp}`);
        const h=JSON.parse(fs.readFileSync(hp,"utf-8")) as {test_scenarios?:unknown[]};
        return ok(h.test_scenarios??[]);
      }
      // deploy
      case "build_image":       return ok(await buildImage(v.requireObject<DeployConfig>("config")));
      case "push_image":        return ok(await pushImage(v.requireObject<DeployConfig>("config")));
      case "deploy":            { const r=await fullDeploy(v.requireObject<DeployConfig>("config"),v.optionalBoolean("skip_build",false)); return r.success?ok(r):{content:[{type:"text" as const,text:JSON.stringify(r,null,2)}],isError:true}; }
      case "rollback":          return ok(await helmRollback(v.requireString("release_name"),v.requireString("namespace"),args["revision"] as number|undefined));
      case "health_check":      return ok(await healthCheck(v.requireObject<DeployConfig>("config")));
      case "get_pods_status":   return ok(await getPodsStatus(v.requireString("namespace"),args["label_selector"] as string|undefined));
      case "get_deploy_logs":   { const r=await exec("kubectl",["logs",v.requireString("pod_name"),"--namespace",v.requireString("namespace"),...(args["container"]?["-c",args["container"] as string]:[]),`--tail=${v.optionalNumber("tail_lines",100)}`]); const raw=r.stdout||r.stderr; return ok({log: raw.length>3000 ? `[...truncated]\n${raw.slice(-3000)}` : raw, success:r.success}); }
      case "get_rollout_status":{ const r=await exec("kubectl",["rollout","status",`deployment/${v.requireString("deployment_name")}`,"--namespace",v.requireString("namespace")]); return ok({output:r.stdout+r.stderr,success:r.success}); }
      // orchestrator
      case "create_pipeline":     return ok(pipelineDB.create(v.requireString("requirement")));
      case "create_task":         { const t=pipelineDB.createTask(v.requireString("pipeline_id"),{title:v.requireString("title"),agent:v.requireEnum("agent",["pm","dev","qa","ops"] as const),status:(args["status"] as "pending"|undefined)??"pending",inputs:(args["inputs"] as Record<string,unknown>)??{},depends_on:(args["depends_on"] as string[])??[]}); return t?ok(t):fail(`Pipeline not found: ${args["pipeline_id"]}`); }
      case "update_task_status":  { const s=v.requireEnum("status",["pending","running","passed","failed","blocked","cancelled"] as const); const t=pipelineDB.updateTask(v.requireString("pipeline_id"),v.requireString("task_id"),{status:s,outputs:args["outputs"] as Record<string,unknown>|undefined,error:args["error"] as string|undefined,finished_at:["passed","failed","cancelled"].includes(s)?new Date().toISOString():undefined,started_at:s==="running"?new Date().toISOString():undefined}); return t?ok(t):fail(`Task not found`); }
      case "record_fix_iteration":{ pipelineDB.recordFix(v.requireString("pipeline_id"),v.requireString("task_id"),{timestamp:new Date().toISOString(),failure_reason:v.requireString("failure_reason"),fix_applied:v.requireString("fix_applied"),outcome:v.requireEnum("outcome",["resolved","unresolved","escalated"] as const)}); return ok({recorded:true}); }
      case "diagnose_failure":    return ok(diagnoseFailure(v.requireEnum("failure_type",["lint","test","build","deploy"] as const),v.requireObject("failure_data")));
      case "get_pipeline_status": { 
        const verbose = v.optionalBoolean("verbose", false);
        const pid = v.requireString("pipeline_id");
        if (verbose) { const p=pipelineDB.get(pid); return p?ok(p):fail(`Pipeline not found: ${pid}`); }
        const s=pipelineDB.getSummary(pid); return s?ok(s):fail(`Pipeline not found: ${pid}`);
      }
      case "get_task_status":     { const p=pipelineDB.get(v.requireString("pipeline_id")); if(!p) return fail("Pipeline not found"); const t=p.tasks.find(x=>x.id===args["task_id"]); return t?ok(t):fail("Task not found"); }
      case "get_fix_history":     { const p=pipelineDB.get(v.requireString("pipeline_id")); if(!p) return fail("Pipeline not found"); const t=p.tasks.find(x=>x.id===args["task_id"]); if(!t) return fail("Task not found"); return ok({iterations:t.fix_iterations,history:t.fix_history.slice(-5),max_allowed:MAX_FIX_ITERATIONS}); }
      case "can_fix":             return ok(pipelineDB.canFix(v.requireString("pipeline_id"),v.requireString("task_id"),MAX_FIX_ITERATIONS));
      case "list_pipelines":      return ok(pipelineDB.list(v.optionalNumber("limit",10)));
      case "finalize_pipeline":   return ok(pipelineDB.finalize(v.requireString("pipeline_id"),v.requireEnum("outcome",["success","partial","failure"] as const),args["summary"] as string|undefined));
      default: return fail(`Unknown tool: ${name}`);
    }
  } catch(err) {
    if (err instanceof McpValidationError) return fail(`Validation: ${err.message}`);
    log.error("handler error", err, { tool: name });
    return fail(`Internal error: ${err instanceof Error ? err.message : String(err)}`);
  }
});

process.on("uncaughtException",   (e) => { log.error("uncaughtException", e);  process.exit(1); });
process.on("unhandledRejection",  (r) => { log.error("unhandledRejection", r instanceof Error ? r : new Error(String(r))); process.exit(1); });

const transport = new StdioServerTransport();
await server.connect(transport);
log.info("server ready", { tools: TOOLS.length });
