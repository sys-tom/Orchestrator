#!/usr/bin/env node
/**
 * Lint MCP Server v4
 * Multi-language lint routing engine.
 * Detects file language → loads profile → runs correct lint tool → returns violations.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { execSync, spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────── Profile Definitions ──────────────────────────

interface LintProfile {
  language: string;
  extensions: string[];
  tools: LintTool[];
  fix_tools?: LintTool[];
}

interface LintTool {
  name: string;
  cmd: string;        // command template, {files} placeholder
  fix_cmd?: string;   // command with --fix
  check_available: string; // command to check if tool is installed
  output_parser: "json" | "text" | "ruff" | "eslint" | "golangci" | "checkstyle";
}

interface LintViolation {
  file: string;
  line: number;
  col: number;
  severity: "error" | "warning" | "info";
  rule: string;
  message: string;
  tool: string;
}

interface LintResult {
  language: string;
  profile: string;
  files_checked: number;
  violations: LintViolation[];
  errors_count: number;
  warnings_count: number;
  fixed_count: number;
  tools_used: string[];
  tools_missing: string[];
  duration_ms: number;
}

// ── Profile Registry ──

const PROFILES: Record<string, LintProfile> = {
  "backend-python": {
    language: "python",
    extensions: [".py"],
    tools: [
      {
        name: "ruff",
        cmd: "ruff check {files} --output-format=json",
        fix_cmd: "ruff check {files} --fix",
        check_available: "ruff --version",
        output_parser: "ruff",
      },
      {
        name: "black",
        cmd: "black {files} --check --diff",
        fix_cmd: "black {files}",
        check_available: "black --version",
        output_parser: "text",
      },
    ],
  },
  "backend-go": {
    language: "go",
    extensions: [".go"],
    tools: [
      {
        name: "golangci-lint",
        cmd: "golangci-lint run {files} --out-format=json",
        fix_cmd: "golangci-lint run {files} --fix",
        check_available: "golangci-lint --version",
        output_parser: "golangci",
      },
      {
        name: "gofmt",
        cmd: "gofmt -l {files}",
        fix_cmd: "gofmt -w {files}",
        check_available: "gofmt -h",
        output_parser: "text",
      },
    ],
  },
  "backend-java": {
    language: "java",
    extensions: [".java"],
    tools: [
      {
        name: "checkstyle",
        cmd: "checkstyle -f json {files}",
        check_available: "checkstyle --version",
        output_parser: "checkstyle",
      },
      {
        name: "google-java-format",
        cmd: "google-java-format --dry-run {files}",
        fix_cmd: "google-java-format -r {files}",
        check_available: "google-java-format --version",
        output_parser: "text",
      },
    ],
  },
  "backend-csharp": {
    language: "csharp",
    extensions: [".cs"],
    tools: [
      {
        name: "dotnet-format",
        cmd: "dotnet format --verify-no-changes --diagnostics",
        fix_cmd: "dotnet format",
        check_available: "dotnet --version",
        output_parser: "text",
      },
    ],
  },
  "backend-cpp": {
    language: "cpp",
    extensions: [".cpp", ".h", ".cc", ".hpp"],
    tools: [
      {
        name: "clang-tidy",
        cmd: "clang-tidy {files}",
        check_available: "clang-tidy --version",
        output_parser: "text",
      },
      {
        name: "clang-format",
        cmd: "clang-format --dry-run -Werror {files}",
        fix_cmd: "clang-format -i {files}",
        check_available: "clang-format --version",
        output_parser: "text",
      },
      {
        name: "cppcheck",
        cmd: "cppcheck --enable=all --xml {files}",
        check_available: "cppcheck --version",
        output_parser: "text",
      },
    ],
  },
  "frontend-vue": {
    language: "vue",
    extensions: [".vue"],
    tools: [
      {
        name: "eslint",
        cmd: "eslint {files} --format=json",
        fix_cmd: "eslint {files} --fix",
        check_available: "eslint --version",
        output_parser: "eslint",
      },
      {
        name: "prettier",
        cmd: "prettier --check {files}",
        fix_cmd: "prettier --write {files}",
        check_available: "prettier --version",
        output_parser: "text",
      },
    ],
  },
  "frontend-javascript": {
    language: "javascript",
    extensions: [".js", ".ts", ".jsx", ".tsx", ".mjs"],
    tools: [
      {
        name: "eslint",
        cmd: "eslint {files} --format=json",
        fix_cmd: "eslint {files} --fix",
        check_available: "eslint --version",
        output_parser: "eslint",
      },
      {
        name: "prettier",
        cmd: "prettier --check {files}",
        fix_cmd: "prettier --write {files}",
        check_available: "prettier --version",
        output_parser: "text",
      },
    ],
  },
  "frontend-html": {
    language: "html",
    extensions: [".html", ".htm"],
    tools: [
      {
        name: "htmlhint",
        cmd: "htmlhint {files} --format=json",
        check_available: "htmlhint --version",
        output_parser: "json",
      },
    ],
  },
  "scripting-bash": {
    language: "bash",
    extensions: [".sh", ".bash"],
    tools: [
      {
        name: "shellcheck",
        cmd: "shellcheck {files} --format=json",
        check_available: "shellcheck --version",
        output_parser: "json",
      },
      {
        name: "shfmt",
        cmd: "shfmt -d {files}",
        fix_cmd: "shfmt -w {files}",
        check_available: "shfmt --version",
        output_parser: "text",
      },
    ],
  },
  "config-yaml": {
    language: "yaml",
    extensions: [".yaml", ".yml"],
    tools: [
      {
        name: "yamllint",
        cmd: "yamllint {files} -f parsable",
        check_available: "yamllint --version",
        output_parser: "text",
      },
    ],
  },
  "config-json": {
    language: "json",
    extensions: [".json"],
    tools: [
      {
        name: "jsonlint",
        cmd: "jsonlint {files}",
        check_available: "jsonlint --version",
        output_parser: "text",
      },
    ],
  },
  "config-toml": {
    language: "toml",
    extensions: [".toml"],
    tools: [
      {
        name: "taplo",
        cmd: "taplo check {files}",
        fix_cmd: "taplo fmt {files}",
        check_available: "taplo --version",
        output_parser: "text",
      },
    ],
  },
  "config-dockerfile": {
    language: "dockerfile",
    extensions: [],
    tools: [
      {
        name: "hadolint",
        cmd: "hadolint {files} --format=json",
        check_available: "hadolint --version",
        output_parser: "json",
      },
    ],
  },
  "infra-terraform": {
    language: "terraform",
    extensions: [".tf", ".tfvars"],
    tools: [
      {
        name: "terraform-fmt",
        cmd: "terraform fmt -check {files}",
        fix_cmd: "terraform fmt {files}",
        check_available: "terraform --version",
        output_parser: "text",
      },
      {
        name: "tflint",
        cmd: "tflint --format=json",
        check_available: "tflint --version",
        output_parser: "json",
      },
    ],
  },
  "infra-helm": {
    language: "helm",
    extensions: [],
    tools: [
      {
        name: "helm-lint",
        cmd: "helm lint {files}",
        check_available: "helm version",
        output_parser: "text",
      },
    ],
  },
  "data-sql": {
    language: "sql",
    extensions: [".sql"],
    tools: [
      {
        name: "sqlfluff",
        cmd: "sqlfluff lint {files} --format=json",
        fix_cmd: "sqlfluff fix {files}",
        check_available: "sqlfluff --version",
        output_parser: "json",
      },
    ],
  },
  "config-nginx": {
    language: "nginx",
    extensions: [".conf"],
    tools: [
      {
        name: "nginx-t",
        cmd: "nginx -t -c {files}",
        check_available: "nginx -v",
        output_parser: "text",
      },
    ],
  },
};

// ─────────────────────────── Language Router ──────────────────────────────

const EXT_TO_PROFILE: Record<string, string> = {};
for (const [profileName, profile] of Object.entries(PROFILES)) {
  for (const ext of profile.extensions) {
    EXT_TO_PROFILE[ext] = profileName;
  }
}

function detectProfile(filePath: string): string {
  const basename = path.basename(filePath);
  if (basename === "Dockerfile" || basename.startsWith("Dockerfile.")) return "config-dockerfile";
  if (basename === "Chart.yaml") return "infra-helm";
  if (basename.endsWith(".tf") || basename.endsWith(".tfvars")) return "infra-terraform";

  const ext = path.extname(filePath).toLowerCase();
  return EXT_TO_PROFILE[ext] ?? "generic";
}

// ─────────────────────────── Violation Parsers ────────────────────────────

function parseRuffOutput(output: string, tool: string): LintViolation[] {
  try {
    const data = JSON.parse(output);
    return data.map((d: any) => ({
      file: d.filename,
      line: d.location?.row ?? 0,
      col: d.location?.column ?? 0,
      severity: d.level === "error" ? "error" : "warning",
      rule: d.code ?? "unknown",
      message: d.message,
      tool,
    }));
  } catch { return []; }
}

function parseEslintOutput(output: string, tool: string): LintViolation[] {
  try {
    const data = JSON.parse(output);
    const violations: LintViolation[] = [];
    for (const file of data) {
      for (const msg of file.messages ?? []) {
        violations.push({
          file: file.filePath,
          line: msg.line ?? 0,
          col: msg.column ?? 0,
          severity: msg.severity === 2 ? "error" : "warning",
          rule: msg.ruleId ?? "unknown",
          message: msg.message,
          tool,
        });
      }
    }
    return violations;
  } catch { return []; }
}

function parseJsonOutput(output: string, tool: string): LintViolation[] {
  try {
    const data = JSON.parse(output);
    const violations: LintViolation[] = [];
    const items = Array.isArray(data) ? data : [data];
    for (const item of items) {
      violations.push({
        file: item.file ?? item.filename ?? "unknown",
        line: item.line ?? item.row ?? 0,
        col: item.col ?? item.column ?? 0,
        severity: (item.severity === "error" || item.level === "error") ? "error" : "warning",
        rule: item.rule ?? item.code ?? "unknown",
        message: item.message ?? item.description ?? String(item),
        tool,
      });
    }
    return violations;
  } catch { return []; }
}

function parseTextOutput(output: string, tool: string, files: string[]): LintViolation[] {
  const violations: LintViolation[] = [];
  const patterns = [
    /^(.+):(\d+):(\d+):\s*(error|warning|info|E|W|I)\s*(.+?):\s*(.+)$/gm,
    /^(.+):(\d+):(\d+):\s+(.+)$/gm,
    /^(.+):(\d+):\s+(.+)$/gm,
  ];
  for (const pattern of patterns) {
    let m;
    while ((m = pattern.exec(output)) !== null) {
      const file = m[1];
      if (!files.some(f => file.includes(path.basename(f)))) continue;
      violations.push({
        file,
        line: parseInt(m[2]) || 0,
        col: parseInt(m[3]) || 0,
        severity: (m[4] === "error" || m[4] === "E") ? "error" : "warning",
        rule: m[5] ?? "lint",
        message: m[6] ?? m[4] ?? "violation",
        tool,
      });
    }
    if (violations.length) break;
  }
  if (!violations.length && output.trim()) {
    // General failure indicator
    violations.push({
      file: files[0] ?? "unknown",
      line: 0,
      col: 0,
      severity: "error",
      rule: tool,
      message: output.slice(0, 500),
      tool,
    });
  }
  return violations;
}

// ─────────────────────────── Lint Runner ──────────────────────────────────

function isToolAvailable(tool: LintTool): boolean {
  try {
    spawnSync(tool.check_available.split(" ")[0], tool.check_available.split(" ").slice(1), { timeout: 3000 });
    return true;
  } catch { return false; }
}

function runLintTool(tool: LintTool, files: string[], fix: boolean, cwd: string): { violations: LintViolation[]; fixed: number; available: boolean } {
  if (!isToolAvailable(tool)) return { violations: [], fixed: 0, available: false };

  const fileList = files.join(" ");
  let fixedCount = 0;

  if (fix && tool.fix_cmd) {
    const fixCmd = tool.fix_cmd.replace("{files}", fileList);
    try {
      spawnSync(fixCmd.split(" ")[0], fixCmd.split(" ").slice(1), { cwd, timeout: 30000 });
      fixedCount = files.length; // optimistic
    } catch { /* best effort */ }
  }

  const cmd = tool.cmd.replace("{files}", fileList);
  const result = spawnSync(cmd.split(" ")[0], cmd.split(" ").slice(1), {
    cwd,
    timeout: 60000,
    encoding: "utf-8",
  });

  const output = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  const combined = output + stderr;

  let violations: LintViolation[] = [];
  switch (tool.output_parser) {
    case "ruff":       violations = parseRuffOutput(output, tool.name); break;
    case "eslint":     violations = parseEslintOutput(output, tool.name); break;
    case "json":       violations = parseJsonOutput(output, tool.name); break;
    case "golangci":   violations = parseJsonOutput(output, tool.name); break;
    case "checkstyle": violations = parseJsonOutput(output, tool.name); break;
    default:           violations = parseTextOutput(combined, tool.name, files); break;
  }

  return { violations, fixed: fixedCount, available: true };
}

function lintFiles(filePaths: string[], fix: boolean, overrideLanguage?: string, cwd = process.env.PROJECT_ROOT ?? process.cwd()): LintResult {
  const start = Date.now();

  // Group files by profile
  const profileGroups: Record<string, string[]> = {};
  for (const fp of filePaths) {
    const profileName = overrideLanguage
      ? Object.entries(PROFILES).find(([, p]) => p.language === overrideLanguage)?.[0] ?? "generic"
      : detectProfile(fp);
    if (!profileGroups[profileName]) profileGroups[profileName] = [];
    profileGroups[profileName].push(fp);
  }

  const allViolations: LintViolation[] = [];
  const toolsUsed: string[] = [];
  const toolsMissing: string[] = [];
  let totalFixed = 0;
  let totalChecked = 0;
  let detectedLanguage = overrideLanguage ?? "mixed";
  let primaryProfile = "mixed";

  for (const [profileName, files] of Object.entries(profileGroups)) {
    const profile = PROFILES[profileName];
    if (!profile) continue;

    detectedLanguage = profile.language;
    primaryProfile = profileName;
    totalChecked += files.length;

    for (const tool of profile.tools) {
      const { violations, fixed, available } = runLintTool(tool, files, fix, cwd);
      if (available) {
        toolsUsed.push(tool.name);
        allViolations.push(...violations);
        totalFixed += fixed;
      } else {
        toolsMissing.push(tool.name);
      }
    }
  }

  return {
    language: detectedLanguage,
    profile: primaryProfile,
    files_checked: totalChecked,
    violations: allViolations,
    errors_count: allViolations.filter(v => v.severity === "error").length,
    warnings_count: allViolations.filter(v => v.severity === "warning").length,
    fixed_count: totalFixed,
    tools_used: [...new Set(toolsUsed)],
    tools_missing: [...new Set(toolsMissing)],
    duration_ms: Date.now() - start,
  };
}

// ─────────────────────────────── MCP Setup ────────────────────────────────

const TOOLS: Tool[] = [
  {
    name: "check",
    description: "Run lint checks on a list of files. Auto-detects language from file extension. Optionally auto-fixes.",
    inputSchema: {
      type: "object",
      properties: {
        paths: { type: "array", items: { type: "string" }, description: "File paths to check" },
        fix: { type: "boolean", description: "Attempt auto-fix (default: false)" },
        language: { type: "string", description: "Override language detection (e.g. 'python', 'go')" },
      },
      required: ["paths"],
    },
  },
  {
    name: "check_file",
    description: "Lint a single file. Auto-detects language.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        fix: { type: "boolean", default: false },
      },
      required: ["path"],
    },
  },
  {
    name: "get_profile",
    description: "Get the lint profile configuration for a given language.",
    inputSchema: {
      type: "object",
      properties: {
        language: { type: "string", description: "Language name (e.g. 'python', 'go', 'vue')" },
      },
      required: ["language"],
    },
  },
  {
    name: "set_profile",
    description: "Override profile configuration for a language (runtime only, not persisted).",
    inputSchema: {
      type: "object",
      properties: {
        language: { type: "string" },
        overrides: { type: "object", description: "Partial profile object to merge" },
      },
      required: ["language", "overrides"],
    },
  },
  {
    name: "list_supported",
    description: "List all supported languages and their lint tools.",
    inputSchema: { type: "object", properties: {} },
  },
];

const server = new Server(
  { name: "lint", version: "4.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    switch (name) {
      case "check": {
        const result = lintFiles(
          args.paths as string[],
          args.fix as boolean ?? false,
          args.language as string | undefined
        );
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "check_file": {
        const result = lintFiles([args.path as string], args.fix as boolean ?? false);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "get_profile": {
        const lang = args.language as string;
        const profile = Object.entries(PROFILES).find(([, p]) => p.language === lang);
        if (!profile) return { content: [{ type: "text", text: `No profile found for language: ${lang}` }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify({ profile_name: profile[0], ...profile[1] }, null, 2) }] };
      }
      case "set_profile": {
        const lang = args.language as string;
        const entry = Object.entries(PROFILES).find(([, p]) => p.language === lang);
        if (!entry) return { content: [{ type: "text", text: `Profile not found: ${lang}` }], isError: true };
        Object.assign(PROFILES[entry[0]], args.overrides);
        return { content: [{ type: "text", text: `Profile updated for ${lang}` }] };
      }
      case "list_supported": {
        const list = Object.entries(PROFILES).map(([profileName, p]) => ({
          profile: profileName,
          language: p.language,
          extensions: p.extensions,
          tools: p.tools.map(t => t.name),
        }));
        return { content: [{ type: "text", text: JSON.stringify(list, null, 2) }] };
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