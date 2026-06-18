/**
 * Lint Module v4
 * Multi-language lint routing engine.
 * Routes each file to its profile → runs the correct tool → normalises output.
 */

import * as path          from "path";
import { exec, isAvailable } from "../utils/executor.js";
import { Logger }         from "../utils/logger.js";

const log = new Logger("lint");

// ─────────────────────────── Types ────────────────────────────────────────

export interface LintTool {
  name:            string;
  bin:             string;
  args:            (files: string[]) => string[];
  fix_args?:       (files: string[]) => string[];
  probe_args:      string[];
  output_format:   "ruff-json" | "eslint-json" | "generic-json" | "text";
}

export interface LintProfile {
  language:   string;
  extensions: string[];
  tools:      LintTool[];
}

export interface LintViolation {
  file:     string;
  line:     number;
  col:      number;
  severity: "error" | "warning" | "info";
  rule:     string;
  message:  string;
  tool:     string;
}

export interface LintResult {
  language:      string;
  profile:       string;
  files_checked: number;
  violations:    LintViolation[];
  errors_count:  number;
  warnings_count:number;
  fixed_count:   number;
  tools_used:    string[];
  tools_missing: string[];
  duration_ms:   number;
}

// ───────────────────────── Profile Registry ───────────────────────────────

export const LINT_PROFILES: Record<string, LintProfile> = {
  "backend-python": {
    language: "python", extensions: [".py"],
    tools: [
      { name: "ruff",  bin: "ruff",  probe_args: ["--version"], args: f => ["check", ...f, "--output-format=json"], fix_args: f => ["check", ...f, "--fix"], output_format: "ruff-json" },
      { name: "black", bin: "black", probe_args: ["--version"], args: f => [...f, "--check", "--diff"],             fix_args: f => [...f],                   output_format: "text"      },
    ],
  },
  "backend-go": {
    language: "go", extensions: [".go"],
    tools: [
      { name: "golangci-lint", bin: "golangci-lint", probe_args: ["--version"], args: f => ["run", ...f, "--out-format=json"], fix_args: f => ["run", ...f, "--fix"], output_format: "generic-json" },
      { name: "gofmt",         bin: "gofmt",         probe_args: ["-h"],        args: f => ["-l",  ...f],                      fix_args: f => ["-w",  ...f],          output_format: "text"         },
    ],
  },
  "backend-java": {
    language: "java", extensions: [".java"],
    tools: [
      { name: "checkstyle",         bin: "checkstyle",         probe_args: ["--version"], args: f => ["-f", "json", ...f],      output_format: "generic-json" },
      { name: "google-java-format", bin: "google-java-format", probe_args: ["--version"], args: f => ["--dry-run", ...f],       fix_args: f => ["-r", ...f], output_format: "text" },
    ],
  },
  "backend-csharp": {
    language: "csharp", extensions: [".cs"],
    tools: [
      { name: "dotnet-format", bin: "dotnet", probe_args: ["--version"], args: () => ["format", "--verify-no-changes"], fix_args: () => ["format"], output_format: "text" },
    ],
  },
  "backend-cpp": {
    language: "cpp", extensions: [".cpp", ".h", ".cc", ".hpp"],
    tools: [
      { name: "clang-tidy",   bin: "clang-tidy",   probe_args: ["--version"], args: f => [...f],                               output_format: "text" },
      { name: "clang-format", bin: "clang-format", probe_args: ["--version"], args: f => ["--dry-run", "-Werror", ...f],        fix_args: f => ["-i", ...f], output_format: "text" },
    ],
  },
  "frontend-vue": {
    language: "vue", extensions: [".vue"],
    tools: [
      { name: "eslint",   bin: "eslint",   probe_args: ["--version"], args: f => [...f, "--format=json"], fix_args: f => [...f, "--fix"], output_format: "eslint-json" },
      { name: "prettier", bin: "prettier", probe_args: ["--version"], args: f => ["--check", ...f],       fix_args: f => ["--write", ...f], output_format: "text"      },
    ],
  },
  "frontend-javascript": {
    language: "javascript", extensions: [".js", ".ts", ".jsx", ".tsx", ".mjs"],
    tools: [
      { name: "eslint",   bin: "eslint",   probe_args: ["--version"], args: f => [...f, "--format=json"], fix_args: f => [...f, "--fix"],    output_format: "eslint-json" },
      { name: "prettier", bin: "prettier", probe_args: ["--version"], args: f => ["--check", ...f],       fix_args: f => ["--write", ...f],  output_format: "text"        },
    ],
  },
  "frontend-html": {
    language: "html", extensions: [".html", ".htm"],
    tools: [
      { name: "htmlhint", bin: "htmlhint", probe_args: ["--version"], args: f => [...f, "--format=json"], output_format: "generic-json" },
    ],
  },
  "scripting-bash": {
    language: "bash", extensions: [".sh", ".bash"],
    tools: [
      { name: "shellcheck", bin: "shellcheck", probe_args: ["--version"], args: f => [...f, "--format=json"], output_format: "generic-json" },
      { name: "shfmt",      bin: "shfmt",      probe_args: ["--version"], args: f => ["-d", ...f],            fix_args: f => ["-w", ...f],  output_format: "text" },
    ],
  },
  "config-yaml": {
    language: "yaml", extensions: [".yaml", ".yml"],
    tools: [
      { name: "yamllint", bin: "yamllint", probe_args: ["--version"], args: f => [...f, "-f", "parsable"], output_format: "text" },
    ],
  },
  "config-json": {
    language: "json", extensions: [".json"],
    tools: [
      { name: "jsonlint", bin: "jsonlint", probe_args: ["--version"], args: f => [...f], output_format: "text" },
    ],
  },
  "config-toml": {
    language: "toml", extensions: [".toml"],
    tools: [
      { name: "taplo", bin: "taplo", probe_args: ["--version"], args: f => ["check", ...f], fix_args: f => ["fmt", ...f], output_format: "text" },
    ],
  },
  "config-dockerfile": {
    language: "dockerfile", extensions: [],
    tools: [
      { name: "hadolint", bin: "hadolint", probe_args: ["--version"], args: f => [...f, "--format=json"], output_format: "generic-json" },
    ],
  },
  "infra-terraform": {
    language: "terraform", extensions: [".tf", ".tfvars"],
    tools: [
      { name: "terraform-fmt", bin: "terraform", probe_args: ["--version"], args: f => ["fmt", "-check", ...f], fix_args: f => ["fmt", ...f], output_format: "text" },
      { name: "tflint",        bin: "tflint",    probe_args: ["--version"], args: () => ["--format=json"],                                    output_format: "generic-json" },
    ],
  },
  "infra-helm": {
    language: "helm", extensions: [],
    tools: [
      { name: "helm-lint", bin: "helm", probe_args: ["version"], args: f => ["lint", ...f], output_format: "text" },
    ],
  },
  "data-sql": {
    language: "sql", extensions: [".sql"],
    tools: [
      { name: "sqlfluff", bin: "sqlfluff", probe_args: ["--version"], args: f => ["lint", ...f, "--format=json"], fix_args: f => ["fix", ...f], output_format: "generic-json" },
    ],
  },
  "config-nginx": {
    language: "nginx", extensions: [".conf"],
    tools: [
      { name: "nginx-t", bin: "nginx", probe_args: ["-v"], args: f => ["-t", "-c", ...f], output_format: "text" },
    ],
  },
};

// ─────────────────── Extension → Profile Routing ──────────────────────────

const EXT_TO_PROFILE = new Map<string, string>();
for (const [name, p] of Object.entries(LINT_PROFILES)) {
  for (const ext of p.extensions) EXT_TO_PROFILE.set(ext, name);
}

export function detectLintProfile(filePath: string): string {
  const basename = path.basename(filePath);
  if (basename === "Dockerfile" || basename.startsWith("Dockerfile.")) return "config-dockerfile";
  if (basename === "Chart.yaml")                                         return "infra-helm";
  return EXT_TO_PROFILE.get(path.extname(filePath).toLowerCase()) ?? "generic";
}

// ──────────────────────── Output Parsers ──────────────────────────────────

function parseRuffJson(stdout: string, tool: string): LintViolation[] {
  try {
    const items = JSON.parse(stdout) as Array<{
      filename: string;
      location?: { row?: number; column?: number };
      level?: string;
      code?: string;
      message: string;
    }>;
    return items.map(d => ({
      file:     d.filename,
      line:     d.location?.row    ?? 0,
      col:      d.location?.column ?? 0,
      severity: d.level === "error" ? "error" : "warning",
      rule:     d.code ?? "unknown",
      message:  d.message,
      tool,
    }));
  } catch { return []; }
}

function parseEslintJson(stdout: string, tool: string): LintViolation[] {
  try {
    const files = JSON.parse(stdout) as Array<{
      filePath: string;
      messages?: Array<{ line?: number; column?: number; severity?: number; ruleId?: string; message: string }>;
    }>;
    return files.flatMap(f =>
      (f.messages ?? []).map(m => ({
        file:     f.filePath,
        line:     m.line     ?? 0,
        col:      m.column   ?? 0,
        severity: m.severity === 2 ? "error" : "warning",
        rule:     m.ruleId   ?? "unknown",
        message:  m.message,
        tool,
      } as LintViolation)),
    );
  } catch { return []; }
}

function parseGenericJson(stdout: string, tool: string, files: string[]): LintViolation[] {
  try {
    const raw   = JSON.parse(stdout);
    const items = Array.isArray(raw) ? raw : [raw];
    return items.map((i: Record<string, unknown>) => ({
      file:     (i["file"] ?? i["filename"] ?? files[0] ?? "unknown") as string,
      line:     (i["line"] ?? i["row"] ?? 0) as number,
      col:      (i["col"]  ?? i["column"] ?? 0) as number,
      severity: (i["severity"] === "error" || i["level"] === "error") ? "error" : "warning",
      rule:     (i["rule"] ?? i["code"] ?? "unknown") as string,
      message:  (i["message"] ?? i["description"] ?? String(i)) as string,
      tool,
    } as LintViolation));
  } catch { return []; }
}

const TEXT_VIOLATION_RE = /^(.+?):(\d+):(\d+):\s+(error|warning|E|W)\s*(.*?):\s*(.+)$/gm;

function parseText(combined: string, tool: string, files: string[]): LintViolation[] {
  const results: LintViolation[] = [];
  let m: RegExpExecArray | null;
  while ((m = TEXT_VIOLATION_RE.exec(combined)) !== null) {
    results.push({
      file:     m[1],
      line:     parseInt(m[2], 10),
      col:      parseInt(m[3], 10),
      severity: m[4] === "error" || m[4] === "E" ? "error" : "warning",
      rule:     m[5]?.trim() || tool,
      message:  m[6]?.trim() || "violation",
      tool,
    });
  }
  // Fallback: if the tool produced any output but we couldn't parse it, surface it
  if (!results.length && combined.trim()) {
    results.push({
      file:     files[0] ?? "unknown",
      line:     0, col: 0,
      severity: "error",
      rule:     tool,
      message:  combined.slice(0, 500),
      tool,
    });
  }
  return results;
}

function parseOutput(stdout: string, stderr: string, tool: LintTool, files: string[]): LintViolation[] {
  const combined = stdout + stderr;
  switch (tool.output_format) {
    case "ruff-json":    return parseRuffJson(stdout, tool.name);
    case "eslint-json":  return parseEslintJson(stdout, tool.name);
    case "generic-json": return parseGenericJson(stdout, tool.name, files);
    default:             return parseText(combined, tool.name, files);
  }
}

// ──────────────────────── Lint Runner ─────────────────────────────────────

async function runTool(
  tool:    LintTool,
  files:   string[],
  fix:     boolean,
  cwd:     string,
): Promise<{ violations: LintViolation[]; fixed: number; available: boolean }> {
  const available = await isAvailable(tool.bin, tool.probe_args);
  if (!available) {
    log.warn("tool not found", { tool: tool.name, bin: tool.bin });
    return { violations: [], fixed: 0, available: false };
  }

  let fixed = 0;
  if (fix && tool.fix_args) {
    const r = await exec(tool.bin, tool.fix_args(files), { cwd, timeout: 30_000 });
    if (r.success) fixed = files.length;
  }

  const r          = await exec(tool.bin, tool.args(files), { cwd, timeout: 60_000 });
  const violations = parseOutput(r.stdout, r.stderr, tool, files);

  log.debug("tool result", { tool: tool.name, violations: violations.length, success: r.success });
  return { violations, fixed, available: true };
}

export async function lintFiles(
  filePaths:    string[],
  fix:          boolean,
  overrideLang: string | undefined,
  cwd:          string,
): Promise<LintResult> {
  const start = Date.now();

  // Group files by detected profile
  const groups = new Map<string, string[]>();
  for (const fp of filePaths) {
    const profileName = overrideLang
      ? (Object.entries(LINT_PROFILES).find(([, p]) => p.language === overrideLang)?.[0] ?? "generic")
      : detectLintProfile(fp);
    const group = groups.get(profileName) ?? [];
    group.push(fp);
    groups.set(profileName, group);
  }

  const allViolations: LintViolation[] = [];
  const toolsUsed:    string[] = [];
  const toolsMissing: string[] = [];
  let fixed   = 0;
  let checked = 0;
  let lang    = overrideLang ?? "mixed";
  let profile = "mixed";

  for (const [profileName, files] of groups) {
    const p = LINT_PROFILES[profileName];
    if (!p) continue;
    lang    = p.language;
    profile = profileName;
    checked += files.length;

    for (const tool of p.tools) {
      const result = await runTool(tool, files, fix, cwd);
      if (result.available) {
        toolsUsed.push(tool.name);
        allViolations.push(...result.violations);
        fixed += result.fixed;
      } else {
        toolsMissing.push(tool.name);
      }
    }
  }

  const errors   = allViolations.filter(v => v.severity === "error");
  const warnings = allViolations.filter(v => v.severity === "warning");

  // Errors always shown first (max 15), then warnings fill remaining slots up to 20 total.
  // "+N more" sentinel tells Agent how much was cut without bloating context.
  const MAX_VIOLATIONS = 20;
  const MAX_ERRORS     = 15;

  const cappedErrors   = errors.slice(0, MAX_ERRORS);
  const remainingSlots = MAX_VIOLATIONS - cappedErrors.length;
  const cappedWarnings = warnings.slice(0, remainingSlots);

  const shownViolations: LintViolation[] = [...cappedErrors, ...cappedWarnings];
  if (errors.length   > MAX_ERRORS)     shownViolations.push({ file: '', line: 0, col: 0, severity: 'error', message: `+${errors.length   - MAX_ERRORS} more errors — fix shown errors first`, rule: '', tool: 'summary' });
  if (warnings.length > remainingSlots) shownViolations.push({ file: '', line: 0, col: 0, severity: 'warning', message: `+${warnings.length - remainingSlots} more warnings`, rule: '', tool: 'summary' });

  return {
    language:      lang,
    profile,
    files_checked: checked,
    violations:    shownViolations,
    errors_count:  errors.length,         // always the real total, not capped
    warnings_count:warnings.length,
    fixed_count:   fixed,
    tools_used:    [...new Set(toolsUsed)],
    tools_missing: [...new Set(toolsMissing)],
    duration_ms:   Date.now() - start,
  };
}
