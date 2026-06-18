#!/usr/bin/env node
/**
 * Code Index MCP Server v4
 * Language-agnostic AST indexing engine.
 * Supports: Python, Go, Java, C#, C++, Vue, JS/TS, HTML, Bash,
 *           YAML/K8s, JSON, TOML, Dockerfile, Terraform, Helm, SQL, Nginx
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
import * as crypto from "crypto";

// ─────────────────────────────── Types ────────────────────────────────────

interface FileIndex {
  path: string;
  language: string;
  profile: string;
  module_role: string;
  exports: {
    functions: string[];
    classes: string[];
    constants: string[];
    interfaces?: string[];
    types?: string[];
  };
  imports: {
    internal: string[];
    external: string[];
  };
  api_endpoints: string[];
  line_count: number;
  last_hash: string;
  last_modified: string;
  change_history: Array<{ hash: string; modified: string; summary: string }>;
  // Language-specific extras
  extras?: Record<string, unknown>;
}

interface ProjectMeta {
  project_name: string;
  detected_stacks: string[];
  active_profiles: string[];
  primary_frontend?: string;
  primary_backend?: string;
  detected_at: string;
  index_version: string;
}

interface ProjectIndex {
  meta: ProjectMeta;
  files: Record<string, FileIndex>;
  symbol_table: Record<string, string[]>; // symbol -> [file_paths]
  dependency_graph: Record<string, string[]>; // file -> [deps]
}

// ─────────────────────────── Language Detection ────────────────────────────

const EXTENSION_MAP: Record<string, { language: string; profile: string }> = {
  ".py":   { language: "python",     profile: "backend-python" },
  ".go":   { language: "go",         profile: "backend-go" },
  ".java": { language: "java",       profile: "backend-java" },
  ".cs":   { language: "csharp",     profile: "backend-csharp" },
  ".cpp":  { language: "cpp",        profile: "backend-cpp" },
  ".h":    { language: "cpp",        profile: "backend-cpp" },
  ".cc":   { language: "cpp",        profile: "backend-cpp" },
  ".hpp":  { language: "cpp",        profile: "backend-cpp" },
  ".vue":  { language: "vue",        profile: "frontend-vue" },
  ".js":   { language: "javascript", profile: "frontend-javascript" },
  ".ts":   { language: "typescript", profile: "frontend-javascript" },
  ".jsx":  { language: "javascript", profile: "frontend-javascript" },
  ".tsx":  { language: "typescript", profile: "frontend-javascript" },
  ".html": { language: "html",       profile: "frontend-html" },
  ".htm":  { language: "html",       profile: "frontend-html" },
  ".sh":   { language: "bash",       profile: "scripting-bash" },
  ".bash": { language: "bash",       profile: "scripting-bash" },
  ".yaml": { language: "yaml",       profile: "config-yaml" },
  ".yml":  { language: "yaml",       profile: "config-yaml" },
  ".json": { language: "json",       profile: "config-json" },
  ".toml": { language: "toml",       profile: "config-toml" },
  ".tf":   { language: "terraform",  profile: "infra-terraform" },
  ".tfvars": { language: "terraform", profile: "infra-terraform" },
  ".sql":  { language: "sql",        profile: "data-sql" },
  ".conf": { language: "nginx",      profile: "config-nginx" },
};

function detectLanguage(filePath: string, content: string): { language: string; profile: string } {
  const basename = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();

  // Filename-based detection
  if (basename === "Dockerfile" || basename.startsWith("Dockerfile.")) {
    return { language: "dockerfile", profile: "config-dockerfile" };
  }
  if (basename === "Chart.yaml" || filePath.includes("/templates/")) {
    return { language: "helm", profile: "infra-helm" };
  }
  if (basename === "nginx.conf" || (ext === ".conf" && content.includes("server {"))) {
    return { language: "nginx", profile: "config-nginx" };
  }

  // K8s YAML detection
  if ((ext === ".yaml" || ext === ".yml") && content.includes("apiVersion:")) {
    return { language: "kubernetes", profile: "config-yaml" };
  }

  // Shebang detection for shell
  if (content.startsWith("#!/bin/bash") || content.startsWith("#!/usr/bin/env bash")) {
    return { language: "bash", profile: "scripting-bash" };
  }

  return EXTENSION_MAP[ext] ?? { language: "unknown", profile: "generic" };
}

// ─────────────────────────────── Parsers ───────────────────────────────────

class LanguageParser {
  static parse(filePath: string, content: string, language: string): Partial<FileIndex> {
    switch (language) {
      case "python":     return this.parsePython(content);
      case "go":         return this.parseGo(content);
      case "java":       return this.parseJava(content);
      case "csharp":     return this.parseCSharp(content);
      case "cpp":        return this.parseCpp(content);
      case "vue":        return this.parseVue(content);
      case "javascript":
      case "typescript": return this.parseJavaScript(content);
      case "html":       return this.parseHtml(content);
      case "bash":       return this.parseBash(content);
      case "kubernetes":
      case "yaml":       return this.parseYaml(content);
      case "json":       return this.parseJson(content, filePath);
      case "toml":       return this.parseToml(content);
      case "dockerfile": return this.parseDockerfile(content);
      case "terraform":  return this.parseTerraform(content);
      case "helm":       return this.parseHelm(content);
      case "sql":        return this.parseSql(content);
      case "nginx":      return this.parseNginx(content);
      default:           return this.parseGeneric(content);
    }
  }

  private static parsePython(content: string): Partial<FileIndex> {
    const functions = [...content.matchAll(/^(?:async\s+)?def\s+([a-zA-Z_][a-zA-Z0-9_]*)/gm)]
      .map(m => m[1]);
    const classes = [...content.matchAll(/^class\s+([a-zA-Z_][a-zA-Z0-9_]*)/gm)]
      .map(m => m[1]);
    const constants = [...content.matchAll(/^([A-Z_][A-Z0-9_]*)\s*=/gm)]
      .map(m => m[1]);
    const internal_imports = [...content.matchAll(/^from\s+(\.[\w.]*)\s+import|^import\s+(\.[\w.]*)/gm)]
      .map(m => m[1] || m[2]).filter(Boolean);
    const external_imports = [...content.matchAll(/^(?:from\s+([\w]+)|import\s+([\w]+))/gm)]
      .map(m => m[1] || m[2]).filter(Boolean);
    const endpoints = [...content.matchAll(/@(?:app|router)\.(get|post|put|delete|patch)\s*\(\s*["']([^"']+)/gm)]
      .map(m => `${m[1].toUpperCase()} ${m[2]}`);

    const module_role = this.extractDocstring(content) ?? this.inferRole(content, functions);

    return {
      exports: { functions, classes, constants },
      imports: { internal: internal_imports, external: external_imports },
      api_endpoints: endpoints,
      module_role,
    };
  }

  private static parseGo(content: string): Partial<FileIndex> {
    const functions = [...content.matchAll(/^func\s+(?:\([^)]+\)\s+)?([A-Z][a-zA-Z0-9_]*)\s*\(/gm)]
      .map(m => m[1]);
    const structs = [...content.matchAll(/^type\s+([A-Z][a-zA-Z0-9_]*)\s+struct/gm)]
      .map(m => m[1]);
    const interfaces = [...content.matchAll(/^type\s+([A-Z][a-zA-Z0-9_]*)\s+interface/gm)]
      .map(m => m[1]);
    const pkg = (content.match(/^package\s+(\w+)/m) || [])[1] ?? "";
    const imports_block = content.match(/import\s*\(([\s\S]*?)\)/);
    const import_lines = imports_block
      ? [...imports_block[1].matchAll(/"([^"]+)"/g)].map(m => m[1])
      : [...content.matchAll(/^import\s+"([^"]+)"/gm)].map(m => m[1]);
    const internal = import_lines.filter(i => !i.includes(".") || i.startsWith("./"));
    const external = import_lines.filter(i => i.includes(".") && !i.startsWith("./"));

    return {
      exports: { functions, classes: structs, constants: [], interfaces },
      imports: { internal, external },
      api_endpoints: [],
      module_role: `Go package: ${pkg}`,
      extras: { package: pkg },
    };
  }

  private static parseJava(content: string): Partial<FileIndex> {
    const classes = [...content.matchAll(/^public\s+(?:abstract\s+)?class\s+(\w+)/gm)].map(m => m[1]);
    const interfaces = [...content.matchAll(/^public\s+interface\s+(\w+)/gm)].map(m => m[1]);
    const functions = [...content.matchAll(/public\s+(?:static\s+)?(?:\w+)\s+([a-z]\w+)\s*\(/gm)].map(m => m[1]);
    const imports = [...content.matchAll(/^import\s+([\w.]+);/gm)].map(m => m[1]);
    const internal = imports.filter(i => !i.startsWith("java.") && !i.startsWith("javax.") && !i.startsWith("org.springframework"));
    const external = imports.filter(i => i.startsWith("java.") || i.startsWith("javax.") || i.startsWith("org.springframework"));
    const endpoints = [...content.matchAll(/@(?:GetMapping|PostMapping|PutMapping|DeleteMapping|RequestMapping)\s*\(\s*(?:value\s*=\s*)?["']([^"']+)/gm)]
      .map(m => m[1]);

    return {
      exports: { functions, classes, constants: [], interfaces },
      imports: { internal, external },
      api_endpoints: endpoints,
      module_role: classes[0] ? `Java class: ${classes[0]}` : "Java module",
    };
  }

  private static parseCSharp(content: string): Partial<FileIndex> {
    const classes = [...content.matchAll(/(?:public|internal)\s+(?:partial\s+)?class\s+(\w+)/gm)].map(m => m[1]);
    const interfaces = [...content.matchAll(/(?:public|internal)\s+interface\s+(\w+)/gm)].map(m => m[1]);
    const functions = [...content.matchAll(/(?:public|private|protected|internal)\s+(?:static\s+|async\s+|virtual\s+|override\s+)*(?:\w+)\s+([A-Z]\w+)\s*\(/gm)].map(m => m[1]);
    const usings = [...content.matchAll(/^using\s+([\w.]+);/gm)].map(m => m[1]);
    const ns = (content.match(/^namespace\s+([\w.]+)/m) || [])[1] ?? "";

    return {
      exports: { functions, classes, constants: [], interfaces },
      imports: { internal: [], external: usings },
      api_endpoints: [],
      module_role: `C# namespace: ${ns}`,
      extras: { namespace: ns },
    };
  }

  private static parseCpp(content: string): Partial<FileIndex> {
    const classes = [...content.matchAll(/^class\s+(\w+)/gm)].map(m => m[1]);
    const functions = [...content.matchAll(/^\w[\w\s*&:<>]+\s+(\w+)\s*\([^)]*\)\s*(?:const\s*)?\{/gm)].map(m => m[1]).filter(f => !["if","for","while","switch"].includes(f));
    const includes = [...content.matchAll(/#include\s+[<"]([^>"]+)[>"]/g)].map(m => m[1]);
    const ns = [...content.matchAll(/^namespace\s+(\w+)/gm)].map(m => m[1]);

    return {
      exports: { functions, classes, constants: [] },
      imports: { internal: includes.filter(i => !i.startsWith("std") && !i.includes("/")), external: includes },
      api_endpoints: [],
      module_role: ns.length ? `C++ namespace: ${ns.join(", ")}` : "C++ module",
    };
  }

  private static parseVue(content: string): Partial<FileIndex> {
    const templateMatches = content.match(/<template>([\s\S]*?)<\/template>/);
    const scriptMatch = content.match(/<script(?:\s+setup)?[^>]*>([\s\S]*?)<\/script>/);
    const scriptContent = scriptMatch ? scriptMatch[1] : "";

    const props = [...scriptContent.matchAll(/defineProps[<(][\s\S]*?[)>]/g)].length > 0
      ? ["defineProps detected"]
      : [...scriptContent.matchAll(/props:\s*\{([^}]+)\}/g)].map(() => "props");
    const emits = [...scriptContent.matchAll(/defineEmits[<(]/g)].map(() => "defineEmits");
    const components = [...scriptContent.matchAll(/import\s+(\w+)\s+from/g)].map(m => m[1]);
    const functions = [...scriptContent.matchAll(/(?:const|function)\s+([a-z]\w+)\s*(?:=\s*(?:async\s+)?\(|(?:\())/g)].map(m => m[1]);

    const jsResult = this.parseJavaScript(scriptContent);

    return {
      exports: { functions, classes: components, constants: [] },
      imports: jsResult.imports ?? { internal: [], external: [] },
      api_endpoints: [],
      module_role: "Vue SFC component",
      extras: { props, emits, is_setup: content.includes("<script setup") },
    };
  }

  private static parseJavaScript(content: string): Partial<FileIndex> {
    const functions = [
      ...[...content.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z_]\w*)/gm)].map(m => m[1]),
      ...[...content.matchAll(/^(?:export\s+)?const\s+([a-zA-Z_]\w*)\s*=\s*(?:async\s*)?\(/gm)].map(m => m[1]),
    ];
    const classes = [...content.matchAll(/^(?:export\s+)?class\s+(\w+)/gm)].map(m => m[1]);
    const constants = [...content.matchAll(/^export\s+(?:const|let)\s+([A-Z_][A-Z0-9_]*)\s*=/gm)].map(m => m[1]);
    const types = [...content.matchAll(/^(?:export\s+)?(?:type|interface)\s+(\w+)/gm)].map(m => m[1]);
    const all_imports = [...content.matchAll(/^import\s+.*\s+from\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
    const internal = all_imports.filter(i => i.startsWith("."));
    const external = all_imports.filter(i => !i.startsWith("."));

    return {
      exports: { functions, classes, constants, types },
      imports: { internal, external },
      api_endpoints: [],
      module_role: functions.length ? `JS/TS module: ${functions.slice(0, 3).join(", ")}` : "JS/TS module",
    };
  }

  private static parseHtml(content: string): Partial<FileIndex> {
    const ids = [...content.matchAll(/\sid\s*=\s*["']([^"']+)/g)].map(m => m[1]);
    const scripts = [...content.matchAll(/<script[^>]*src\s*=\s*["']([^"']+)/g)].map(m => m[1]);
    const links = [...content.matchAll(/<link[^>]*href\s*=\s*["']([^"']+)/g)].map(m => m[1]);

    return {
      exports: { functions: [], classes: ids, constants: [] },
      imports: { internal: scripts.filter(s => !s.startsWith("http")), external: scripts.filter(s => s.startsWith("http")) },
      api_endpoints: [],
      module_role: (content.match(/<title>([^<]+)/) || ["", "HTML page"])[1],
      extras: { links },
    };
  }

  private static parseBash(content: string): Partial<FileIndex> {
    const functions = [...content.matchAll(/^(?:function\s+)?([a-zA-Z_]\w*)\s*\(\s*\)\s*\{/gm)].map(m => m[1]);
    const exports_vars = [...content.matchAll(/^export\s+([A-Z_]\w*)/gm)].map(m => m[1]);
    const sources = [...content.matchAll(/^(?:source|\.)\s+([^\s]+)/gm)].map(m => m[1]);

    return {
      exports: { functions, classes: [], constants: exports_vars },
      imports: { internal: sources, external: [] },
      api_endpoints: [],
      module_role: this.extractBashDescription(content),
    };
  }

  private static parseYaml(content: string, isK8s = false): Partial<FileIndex> {
    const top_keys = [...content.matchAll(/^([a-zA-Z][\w-]*)\s*:/gm)].map(m => m[1]).slice(0, 15);
    const kind = (content.match(/^kind:\s*(\w+)/m) || [])[1];
    const name = (content.match(/^\s+name:\s*([^\s]+)/m) || [])[1];
    const ns = (content.match(/^\s+namespace:\s*([^\s]+)/m) || [])[1];

    return {
      exports: { functions: [], classes: kind ? [kind] : [], constants: top_keys },
      imports: { internal: [], external: [] },
      api_endpoints: [],
      module_role: kind ? `K8s ${kind}: ${name ?? "unnamed"} [ns: ${ns ?? "default"}]` : `YAML config: ${top_keys.slice(0, 3).join(", ")}`,
      extras: { kind, name, namespace: ns },
    };
  }

  private static parseJson(content: string, filePath: string): Partial<FileIndex> {
    try {
      const obj = JSON.parse(content);
      const keys = Object.keys(obj).slice(0, 15);
      const isPackageJson = path.basename(filePath) === "package.json";
      const isTsconfig = path.basename(filePath) === "tsconfig.json";
      const isOpenAPI = obj.openapi || obj.swagger;

      let role = `JSON config: ${keys.slice(0, 3).join(", ")}`;
      if (isPackageJson) role = `npm package: ${obj.name ?? "unnamed"} v${obj.version ?? "?"}`;
      if (isTsconfig) role = "TypeScript configuration";
      if (isOpenAPI) role = `OpenAPI spec v${obj.openapi ?? obj.swagger}: ${obj.info?.title ?? "unnamed"}`;

      return {
        exports: { functions: [], classes: [], constants: keys },
        imports: { internal: [], external: [] },
        api_endpoints: isOpenAPI ? Object.keys(obj.paths ?? {}) : [],
        module_role: role,
        extras: { schema_type: isPackageJson ? "package.json" : isTsconfig ? "tsconfig" : isOpenAPI ? "openapi" : "config" },
      };
    } catch {
      return { exports: { functions: [], classes: [], constants: [] }, imports: { internal: [], external: [] }, api_endpoints: [], module_role: "JSON file (parse error)" };
    }
  }

  private static parseToml(content: string): Partial<FileIndex> {
    const sections = [...content.matchAll(/^\[([^\]]+)\]/gm)].map(m => m[1]);
    return {
      exports: { functions: [], classes: [], constants: sections },
      imports: { internal: [], external: [] },
      api_endpoints: [],
      module_role: `TOML config: sections [${sections.slice(0, 5).join(", ")}]`,
    };
  }

  private static parseDockerfile(content: string): Partial<FileIndex> {
    const froms = [...content.matchAll(/^FROM\s+([^\s]+)(?:\s+AS\s+(\w+))?/gim)].map(m => `${m[1]}${m[2] ? ` AS ${m[2]}` : ""}`);
    const exposes = [...content.matchAll(/^EXPOSE\s+(\d+)/gim)].map(m => m[1]);
    const stages = froms.length;

    return {
      exports: { functions: [], classes: [], constants: exposes.map(p => `PORT_${p}`) },
      imports: { internal: [], external: froms },
      api_endpoints: exposes.map(p => `EXPOSE ${p}`),
      module_role: `Dockerfile: ${stages} stage(s) — ${froms[froms.length - 1]}`,
      extras: { stages, base_images: froms, exposed_ports: exposes },
    };
  }

  private static parseTerraform(content: string): Partial<FileIndex> {
    const resources = [...content.matchAll(/^resource\s+"([^"]+)"\s+"([^"]+)"/gm)].map(m => `${m[1]}.${m[2]}`);
    const variables = [...content.matchAll(/^variable\s+"([^"]+)"/gm)].map(m => m[1]);
    const outputs = [...content.matchAll(/^output\s+"([^"]+)"/gm)].map(m => m[1]);
    const modules = [...content.matchAll(/^module\s+"([^"]+)"/gm)].map(m => m[1]);

    return {
      exports: { functions: outputs, classes: modules, constants: variables },
      imports: { internal: modules, external: resources },
      api_endpoints: [],
      module_role: `Terraform: ${resources.length} resources, ${variables.length} vars`,
      extras: { resources, variables, outputs, modules },
    };
  }

  private static parseHelm(content: string): Partial<FileIndex> {
    const name = (content.match(/^name:\s*([^\s]+)/m) || [])[1];
    const version = (content.match(/^version:\s*([^\s]+)/m) || [])[1];
    const app_version = (content.match(/^appVersion:\s*([^\s]+)/m) || [])[1];
    const deps = [...content.matchAll(/^  - name:\s*([^\s]+)/gm)].map(m => m[1]);

    return {
      exports: { functions: [], classes: [], constants: [] },
      imports: { internal: [], external: deps },
      api_endpoints: [],
      module_role: `Helm chart: ${name ?? "unnamed"} v${version ?? "?"}`,
      extras: { chart_name: name, version, app_version, dependencies: deps },
    };
  }

  private static parseSql(content: string): Partial<FileIndex> {
    const tables = [...content.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?(\w+)[`"]?/gi)].map(m => m[1]);
    const procedures = [...content.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?(?:PROCEDURE|FUNCTION)\s+[`"]?(\w+)[`"]?/gi)].map(m => m[1]);
    const indexes = [...content.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+[`"]?(\w+)[`"]?/gi)].map(m => m[1]);

    return {
      exports: { functions: procedures, classes: tables, constants: indexes },
      imports: { internal: [], external: [] },
      api_endpoints: [],
      module_role: tables.length ? `SQL migration: tables [${tables.join(", ")}]` : "SQL script",
      extras: { tables, procedures, indexes },
    };
  }

  private static parseNginx(content: string): Partial<FileIndex> {
    const servers = [...content.matchAll(/server_name\s+([^;]+);/g)].map(m => m[1].trim());
    const locations = [...content.matchAll(/location\s+([^\s{]+)\s*\{/g)].map(m => m[1]);
    const upstreams = [...content.matchAll(/upstream\s+(\w+)\s*\{/g)].map(m => m[1]);

    return {
      exports: { functions: locations, classes: upstreams, constants: [] },
      imports: { internal: [], external: [] },
      api_endpoints: locations,
      module_role: `Nginx: server [${servers.join(", ")}]`,
      extras: { servers, locations, upstreams },
    };
  }

  private static parseGeneric(content: string): Partial<FileIndex> {
    const lines = content.split("\n").length;
    return {
      exports: { functions: [], classes: [], constants: [] },
      imports: { internal: [], external: [] },
      api_endpoints: [],
      module_role: `Generic file (${lines} lines)`,
    };
  }

  private static extractDocstring(content: string): string | null {
    const m = content.match(/^(?:"""([\s\S]*?)"""|'''([\s\S]*?)''')/);
    if (m) return (m[1] || m[2]).split("\n")[0].trim();
    return null;
  }

  private static extractBashDescription(content: string): string {
    const m = content.match(/^#\s*(.+)/m);
    if (m && !m[1].startsWith("!")) return m[1].trim();
    return "Bash script";
  }

  private static inferRole(content: string, functions: string[]): string {
    if (functions.length === 0) return "Module";
    return `Module: ${functions.slice(0, 3).join(", ")}`;
  }
}

// ─────────────────────────────── Indexer ──────────────────────────────────

class CodeIndexer {
  private projectRoot: string;
  private indexDir: string;
  private indexPath: string;
  private index: ProjectIndex;

  private readonly IGNORED_DIRS = new Set([
    "node_modules", ".git", "dist", "build", "__pycache__", ".tox",
    "vendor", "target", "bin", "obj", ".terraform", ".pytest_cache",
    "coverage", ".nyc_output", "browsers", ".test-reports",
  ]);

  constructor(projectRoot: string) {
    this.projectRoot = projectRoot;
    this.indexDir = path.join(projectRoot, ".project-index");
    this.indexPath = path.join(this.indexDir, "index.json");
    this.index = this.loadOrCreate();
  }

  private loadOrCreate(): ProjectIndex {
    if (fs.existsSync(this.indexPath)) {
      try {
        return JSON.parse(fs.readFileSync(this.indexPath, "utf-8"));
      } catch {
        // fall through to create
      }
    }
    return {
      meta: {
        project_name: path.basename(this.projectRoot),
        detected_stacks: [],
        active_profiles: [],
        detected_at: new Date().toISOString(),
        index_version: "4.0",
      },
      files: {},
      symbol_table: {},
      dependency_graph: {},
    };
  }

  private save(): void {
    if (!fs.existsSync(this.indexDir)) fs.mkdirSync(this.indexDir, { recursive: true });
    fs.writeFileSync(this.indexPath, JSON.stringify(this.index, null, 2));
    // Also write meta.json separately for quick access
    fs.writeFileSync(
      path.join(this.indexDir, "meta.json"),
      JSON.stringify(this.index.meta, null, 2)
    );
  }

  private hashContent(content: string): string {
    return crypto.createHash("sha256").update(content).digest("hex").slice(0, 7);
  }

  private shouldIgnore(filePath: string): boolean {
    const parts = filePath.split(path.sep);
    return parts.some(p => this.IGNORED_DIRS.has(p));
  }

  // ── Public API ──

  detectStacks(rootDir: string = this.projectRoot): { stacks: string[]; profiles: string[]; meta: ProjectMeta } {
    const detected_stacks = new Set<string>();
    const active_profiles = new Set<string>();
    let primary_frontend: string | undefined;
    let primary_backend: string | undefined;

    // Load detection rules
    const rulesPath = path.join(this.projectRoot, "config/detection-rules.json");
    let rules: any[] = [];
    if (fs.existsSync(rulesPath)) {
      rules = JSON.parse(fs.readFileSync(rulesPath, "utf-8")).detection_rules;
    }

    // Walk project
    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }

      for (const entry of entries) {
        if (this.IGNORED_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          const ext = path.extname(entry.name).toLowerCase();
          const lang = EXTENSION_MAP[ext];
          if (lang) {
            detected_stacks.add(lang.language);
            active_profiles.add(lang.profile);

            if (["vue", "react", "javascript", "html"].includes(lang.language) && !primary_frontend) {
              primary_frontend = lang.language;
            }
            if (["python", "go", "java", "csharp", "cpp"].includes(lang.language) && !primary_backend) {
              primary_backend = lang.language;
            }
          }
          // Special filenames
          if (entry.name === "Dockerfile" || entry.name.startsWith("Dockerfile.")) {
            detected_stacks.add("dockerfile"); active_profiles.add("config-dockerfile");
          }
          if (entry.name === "Chart.yaml") {
            detected_stacks.add("helm"); active_profiles.add("infra-helm");
          }
        }
      }
    };

    walk(rootDir);

    const meta: ProjectMeta = {
      project_name: path.basename(rootDir),
      detected_stacks: [...detected_stacks],
      active_profiles: [...active_profiles],
      primary_frontend,
      primary_backend,
      detected_at: new Date().toISOString(),
      index_version: "4.0",
    };

    this.index.meta = meta;
    this.save();
    return { stacks: [...detected_stacks], profiles: [...active_profiles], meta };
  }

  indexFile(filePath: string): FileIndex | null {
    const absPath = path.isAbsolute(filePath) ? filePath : path.join(this.projectRoot, filePath);
    if (!fs.existsSync(absPath) || this.shouldIgnore(absPath)) return null;

    let content: string;
    try { content = fs.readFileSync(absPath, "utf-8"); } catch { return null; }

    const relPath = path.relative(this.projectRoot, absPath);
    const hash = this.hashContent(content);
    const existing = this.index.files[relPath];

    // Skip if unchanged
    if (existing && existing.last_hash === hash) return existing;

    const { language, profile } = detectLanguage(absPath, content);
    const parsed = LanguageParser.parse(absPath, content, language);
    const lines = content.split("\n").length;

    const fileIndex: FileIndex = {
      path: relPath,
      language,
      profile,
      module_role: parsed.module_role ?? "Unknown",
      exports: parsed.exports ?? { functions: [], classes: [], constants: [] },
      imports: parsed.imports ?? { internal: [], external: [] },
      api_endpoints: parsed.api_endpoints ?? [],
      line_count: lines,
      last_hash: hash,
      last_modified: new Date().toISOString(),
      change_history: existing
        ? [...(existing.change_history ?? []).slice(-9), { hash: existing.last_hash, modified: existing.last_modified, summary: "updated" }]
        : [],
      extras: parsed.extras,
    };

    this.index.files[relPath] = fileIndex;
    this.updateSymbolTable(relPath, fileIndex);
    this.updateDependencyGraph(relPath, fileIndex);
    this.save();
    return fileIndex;
  }

  indexAll(rootDir: string = this.projectRoot): { indexed: number; errors: number } {
    let indexed = 0, errors = 0;
    const walk = (dir: string) => {
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (this.IGNORED_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          const result = this.indexFile(full);
          result ? indexed++ : (entry.name.includes(".") ? errors++ : null);
        }
      }
    };
    walk(rootDir);
    return { indexed, errors };
  }

  queryIndex(query: string, limit = 20): FileIndex[] {
    const q = query.toLowerCase();
    const results: Array<{ score: number; file: FileIndex }> = [];

    for (const file of Object.values(this.index.files)) {
      let score = 0;
      if (file.path.toLowerCase().includes(q)) score += 10;
      if (file.module_role.toLowerCase().includes(q)) score += 8;
      if (file.exports.functions.some(f => f.toLowerCase().includes(q))) score += 5;
      if (file.exports.classes.some(c => c.toLowerCase().includes(q))) score += 5;
      if (file.language.toLowerCase().includes(q)) score += 3;
      if (score > 0) results.push({ score, file });
    }

    return results.sort((a, b) => b.score - a.score).slice(0, limit).map(r => r.file);
  }

  searchSymbol(symbol: string): Array<{ file: string; role: string; kind: string }> {
    const results: Array<{ file: string; role: string; kind: string }> = [];
    for (const [filePath, idx] of Object.entries(this.index.files)) {
      if (idx.exports.functions.includes(symbol)) results.push({ file: filePath, role: idx.module_role, kind: "function" });
      if (idx.exports.classes.includes(symbol)) results.push({ file: filePath, role: idx.module_role, kind: "class" });
      if (idx.exports.constants.includes(symbol)) results.push({ file: filePath, role: idx.module_role, kind: "constant" });
    }
    return results;
  }

  getDependencyGraph(): Record<string, string[]> {
    return this.index.dependency_graph;
  }

  getMeta(): ProjectMeta {
    return this.index.meta;
  }

  getFileSummary(filePath: string): FileIndex | null {
    const relPath = path.isAbsolute(filePath) ? path.relative(this.projectRoot, filePath) : filePath;
    return this.index.files[relPath] ?? null;
  }

  removeFile(filePath: string): void {
    const relPath = path.isAbsolute(filePath) ? path.relative(this.projectRoot, filePath) : filePath;
    if (this.index.files[relPath]) {
      delete this.index.files[relPath];
      this.rebuildSymbolTable();
      this.save();
    }
  }

  private updateSymbolTable(filePath: string, fileIndex: FileIndex): void {
    const allSymbols = [
      ...fileIndex.exports.functions,
      ...fileIndex.exports.classes,
      ...fileIndex.exports.constants,
    ];
    for (const sym of allSymbols) {
      if (!this.index.symbol_table[sym]) this.index.symbol_table[sym] = [];
      if (!this.index.symbol_table[sym].includes(filePath)) {
        this.index.symbol_table[sym].push(filePath);
      }
    }
  }

  private updateDependencyGraph(filePath: string, fileIndex: FileIndex): void {
    this.index.dependency_graph[filePath] = fileIndex.imports.internal;
  }

  private rebuildSymbolTable(): void {
    this.index.symbol_table = {};
    for (const [fp, fi] of Object.entries(this.index.files)) {
      this.updateSymbolTable(fp, fi);
    }
  }
}

// ──────────────────────────── MCP Server ──────────────────────────────────

const projectRoot = process.env.PROJECT_ROOT ?? process.cwd();
const indexer = new CodeIndexer(projectRoot);

const TOOLS: Tool[] = [
  {
    name: "detect_stacks",
    description: "Scan the project and detect all technology stacks present. Updates meta.json.",
    inputSchema: {
      type: "object",
      properties: {
        root_dir: { type: "string", description: "Project root directory (defaults to PROJECT_ROOT env)" },
      },
    },
  },
  {
    name: "get_meta",
    description: "Return the project meta.json (detected stacks, profiles, primary languages).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "index_file",
    description: "Index a single file (or re-index if changed). Returns the file's semantic summary.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute or relative path to the file" },
      },
      required: ["path"],
    },
  },
  {
    name: "index_all",
    description: "Full project re-index. Use after large refactors.",
    inputSchema: {
      type: "object",
      properties: {
        root_dir: { type: "string" },
      },
    },
  },
  {
    name: "query_index",
    description: "Full-text semantic search over the index. Returns matching file summaries.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search term (function name, module role, language, etc.)" },
        limit: { type: "number", description: "Max results (default: 20)" },
      },
      required: ["query"],
    },
  },
  {
    name: "search_symbol",
    description: "Find which files export a given symbol (function/class/constant).",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Exact symbol name to search for" },
      },
      required: ["symbol"],
    },
  },
  {
    name: "get_dependency_graph",
    description: "Return the full file dependency graph (file → internal imports).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_file_summary",
    description: "Get the indexed summary for a specific file without reading its source.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
      },
      required: ["path"],
    },
  },
  {
    name: "remove_file",
    description: "Remove a deleted file from the index.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
      },
      required: ["path"],
    },
  },
  {
    name: "list_exports",
    description: "List all exported symbols across the project, optionally filtered by language.",
    inputSchema: {
      type: "object",
      properties: {
        language: { type: "string", description: "Filter by language (e.g. 'python', 'go')" },
        kind: { type: "string", enum: ["function", "class", "constant", "all"], description: "Symbol kind" },
      },
    },
  },
  {
    name: "find_usages",
    description: "Find files that import a given module path or package.",
    inputSchema: {
      type: "object",
      properties: {
        module: { type: "string", description: "Module path or package name to find usages of" },
      },
      required: ["module"],
    },
  },
];

const server = new Server(
  { name: "code-index", version: "4.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    switch (name) {
      case "detect_stacks": {
        const result = indexer.detectStacks(args.root_dir ?? projectRoot);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "get_meta": {
        return { content: [{ type: "text", text: JSON.stringify(indexer.getMeta(), null, 2) }] };
      }
      case "index_file": {
        const result = indexer.indexFile(args.path as string);
        if (!result) return { content: [{ type: "text", text: `Failed to index: ${args.path}` }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "index_all": {
        const result = indexer.indexAll(args.root_dir ?? projectRoot);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "query_index": {
        const results = indexer.queryIndex(args.query as string, args.limit as number ?? 20);
        return { content: [{ type: "text", text: JSON.stringify(results, null, 2) }] };
      }
      case "search_symbol": {
        const results = indexer.searchSymbol(args.symbol as string);
        return { content: [{ type: "text", text: JSON.stringify(results, null, 2) }] };
      }
      case "get_dependency_graph": {
        return { content: [{ type: "text", text: JSON.stringify(indexer.getDependencyGraph(), null, 2) }] };
      }
      case "get_file_summary": {
        const result = indexer.getFileSummary(args.path as string);
        if (!result) return { content: [{ type: "text", text: `Not indexed: ${args.path}` }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "remove_file": {
        indexer.removeFile(args.path as string);
        return { content: [{ type: "text", text: `Removed from index: ${args.path}` }] };
      }
      case "list_exports": {
        const meta = indexer.getMeta();
        // Read from full index
        const indexData = JSON.parse(
          fs.readFileSync(path.join(projectRoot, ".project-index", "index.json"), "utf-8")
        ) as ProjectIndex;
        const kind = (args.kind as string) ?? "all";
        const lang = args.language as string | undefined;
        const results: Array<{ symbol: string; kind: string; file: string; language: string }> = [];
        for (const [fp, fi] of Object.entries(indexData.files)) {
          if (lang && fi.language !== lang) continue;
          if (kind === "all" || kind === "function") fi.exports.functions.forEach(s => results.push({ symbol: s, kind: "function", file: fp, language: fi.language }));
          if (kind === "all" || kind === "class") fi.exports.classes.forEach(s => results.push({ symbol: s, kind: "class", file: fp, language: fi.language }));
          if (kind === "all" || kind === "constant") fi.exports.constants.forEach(s => results.push({ symbol: s, kind: "constant", file: fp, language: fi.language }));
        }
        return { content: [{ type: "text", text: JSON.stringify(results, null, 2) }] };
      }
      case "find_usages": {
        const mod = args.module as string;
        const indexData = JSON.parse(
          fs.readFileSync(path.join(projectRoot, ".project-index", "index.json"), "utf-8")
        ) as ProjectIndex;
        const usages: Array<{ file: string; language: string }> = [];
        for (const [fp, fi] of Object.entries(indexData.files)) {
          const allImports = [...fi.imports.internal, ...fi.imports.external];
          if (allImports.some(i => i.includes(mod))) {
            usages.push({ file: fp, language: fi.language });
          }
        }
        return { content: [{ type: "text", text: JSON.stringify(usages, null, 2) }] };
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