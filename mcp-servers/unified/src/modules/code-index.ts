/**
 * Code-Index Module v4
 * Language-agnostic AST indexing engine.
 */

import * as fs     from "fs";
import * as path   from "path";
import * as crypto from "crypto";
import { Logger }  from "../utils/logger.js";

const log = new Logger("code-index");

// ─────────────────────────────── Types ────────────────────────────────────

export interface FileIndex {
  path:           string;
  language:       string;
  profile:        string;
  module_role:    string;
  exports: {
    functions:  string[];
    classes:    string[];
    constants:  string[];
    interfaces?: string[];
    types?:     string[];
  };
  imports: {
    internal: string[];
    external: string[];
  };
  api_endpoints:  string[];
  line_count:     number;
  last_hash:      string;
  last_modified:  string;
  change_history: Array<{ hash: string; modified: string; summary: string }>;
  extras?:        Record<string, unknown>;
}

export interface ProjectMeta {
  project_name:     string;
  detected_stacks:  string[];
  active_profiles:  string[];
  primary_frontend?: string;
  primary_backend?:  string;
  detected_at:      string;
  index_version:    string;
}

export interface ProjectIndex {
  meta:             ProjectMeta;
  files:            Record<string, FileIndex>;
  symbol_table:     Record<string, string[]>;
  dependency_graph: Record<string, string[]>;
}

// ─────────────────────────── Language Detection ───────────────────────────

export const EXTENSION_MAP: Readonly<Record<string, { language: string; profile: string }>> = {
  ".py":     { language: "python",     profile: "backend-python"      },
  ".go":     { language: "go",         profile: "backend-go"          },
  ".java":   { language: "java",       profile: "backend-java"        },
  ".cs":     { language: "csharp",     profile: "backend-csharp"      },
  ".cpp":    { language: "cpp",        profile: "backend-cpp"         },
  ".h":      { language: "cpp",        profile: "backend-cpp"         },
  ".cc":     { language: "cpp",        profile: "backend-cpp"         },
  ".hpp":    { language: "cpp",        profile: "backend-cpp"         },
  ".vue":    { language: "vue",        profile: "frontend-vue"        },
  ".js":     { language: "javascript", profile: "frontend-javascript" },
  ".ts":     { language: "typescript", profile: "frontend-javascript" },
  ".jsx":    { language: "javascript", profile: "frontend-javascript" },
  ".tsx":    { language: "typescript", profile: "frontend-javascript" },
  ".html":   { language: "html",       profile: "frontend-html"       },
  ".htm":    { language: "html",       profile: "frontend-html"       },
  ".sh":     { language: "bash",       profile: "scripting-bash"      },
  ".bash":   { language: "bash",       profile: "scripting-bash"      },
  ".yaml":   { language: "yaml",       profile: "config-yaml"         },
  ".yml":    { language: "yaml",       profile: "config-yaml"         },
  ".json":   { language: "json",       profile: "config-json"         },
  ".toml":   { language: "toml",       profile: "config-toml"         },
  ".tf":     { language: "terraform",  profile: "infra-terraform"     },
  ".tfvars": { language: "terraform",  profile: "infra-terraform"     },
  ".sql":    { language: "sql",        profile: "data-sql"            },
  ".conf":   { language: "nginx",      profile: "config-nginx"        },
};

export function detectLanguage(
  filePath: string,
  content:  string,
): { language: string; profile: string } {
  const basename = path.basename(filePath);
  const ext      = path.extname(filePath).toLowerCase();

  if (basename === "Dockerfile" || basename.startsWith("Dockerfile."))
    return { language: "dockerfile", profile: "config-dockerfile" };

  if (basename === "Chart.yaml" || filePath.includes("/templates/"))
    return { language: "helm", profile: "infra-helm" };

  if (basename === "nginx.conf" || (ext === ".conf" && content.includes("server {")))
    return { language: "nginx", profile: "config-nginx" };

  if ((ext === ".yaml" || ext === ".yml") && content.includes("apiVersion:"))
    return { language: "kubernetes", profile: "config-yaml" };

  if (content.startsWith("#!/bin/bash") || content.startsWith("#!/usr/bin/env bash"))
    return { language: "bash", profile: "scripting-bash" };

  return EXTENSION_MAP[ext] ?? { language: "unknown", profile: "generic" };
}

// ──────────────────────────── Language Parsers ────────────────────────────

type ParseResult = Pick<FileIndex, "exports" | "imports" | "api_endpoints" | "module_role" | "extras">;

const EMPTY_EXPORTS = (): FileIndex["exports"] => ({ functions: [], classes: [], constants: [] });
const EMPTY_IMPORTS = (): FileIndex["imports"] => ({ internal: [], external: [] });

function matchAll(content: string, pattern: RegExp): string[] {
  return [...content.matchAll(pattern)].map(m => m[1]).filter(Boolean);
}

export class LanguageParser {
  static parse(filePath: string, content: string, language: string): ParseResult {
    try {
      switch (language) {
        case "python":      return this.python(content);
        case "go":          return this.go(content);
        case "java":        return this.java(content);
        case "csharp":      return this.csharp(content);
        case "cpp":         return this.cpp(content);
        case "vue":         return this.vue(content);
        case "javascript":
        case "typescript":  return this.javascript(content);
        case "html":        return this.html(content);
        case "bash":        return this.bash(content);
        case "kubernetes":
        case "yaml":        return this.yaml(content);
        case "json":        return this.json(content, filePath);
        case "toml":        return this.toml(content);
        case "dockerfile":  return this.dockerfile(content);
        case "terraform":   return this.terraform(content);
        case "helm":        return this.helm(content);
        case "sql":         return this.sql(content);
        case "nginx":       return this.nginx(content);
        default:
          return { exports: EMPTY_EXPORTS(), imports: EMPTY_IMPORTS(), api_endpoints: [], module_role: "Unknown file" };
      }
    } catch (err) {
      log.warn("parse error", err);
      return { exports: EMPTY_EXPORTS(), imports: EMPTY_IMPORTS(), api_endpoints: [], module_role: "Parse failed" };
    }
  }

  private static python(c: string): ParseResult {
    const functions      = matchAll(c, /^(?:async\s+)?def\s+([a-zA-Z_]\w*)/gm);
    const classes        = matchAll(c, /^class\s+([a-zA-Z_]\w*)/gm);
    const constants      = matchAll(c, /^([A-Z_][A-Z0-9_]*)\s*=/gm);
    const internal       = matchAll(c, /^from\s+(\.[.\w]*)\s+import/gm);
    const external       = matchAll(c, /^(?:from\s+([\w]+)|import\s+([\w]+))/gm);
    const api_endpoints  = [...c.matchAll(/@(?:app|router)\.(get|post|put|delete|patch)\s*\(\s*["']([^"']+)/gm)].map(m => `${m[1].toUpperCase()} ${m[2]}`);
    const docstring      = c.match(/^(?:"""([\s\S]*?)"""|'''([\s\S]*?)''')/);
    const module_role    = docstring
      ? (docstring[1] ?? docstring[2]).split("\n")[0].trim()
      : `Module: ${functions.slice(0, 3).join(", ")}`;
    return { exports: { functions, classes, constants }, imports: { internal, external }, api_endpoints, module_role };
  }

  private static go(c: string): ParseResult {
    const functions  = matchAll(c, /^func\s+(?:\([^)]+\)\s+)?([A-Z]\w*)\s*\(/gm);
    const structs    = matchAll(c, /^type\s+([A-Z]\w*)\s+struct/gm);
    const interfaces = matchAll(c, /^type\s+([A-Z]\w*)\s+interface/gm);
    const pkg        = (c.match(/^package\s+(\w+)/m) ?? [])[1] ?? "";
    const impBlock   = c.match(/import\s*\(([^)]+)\)/);
    const allImports = impBlock
      ? matchAll(impBlock[1], /"([^"]+)"/gm)
      : matchAll(c, /^import\s+"([^"]+)"/gm);
    return {
      exports:        { functions, classes: structs, constants: [], interfaces },
      imports:        { internal: allImports.filter(i => !i.includes(".")), external: allImports.filter(i => i.includes(".")) },
      api_endpoints:  [],
      module_role:    `Go package: ${pkg}`,
      extras:         { package: pkg },
    };
  }

  private static java(c: string): ParseResult {
    const classes    = matchAll(c, /^public\s+(?:abstract\s+)?class\s+(\w+)/gm);
    const interfaces = matchAll(c, /^public\s+interface\s+(\w+)/gm);
    const functions  = matchAll(c, /public\s+(?:static\s+)?(?:\w+)\s+([a-z]\w+)\s*\(/gm);
    const allImports = matchAll(c, /^import\s+([\w.]+);/gm);
    const endpoints  = [...c.matchAll(/@(?:GetMapping|PostMapping|PutMapping|DeleteMapping|RequestMapping)\s*\(\s*(?:value\s*=\s*)?["']([^"']+)/gm)].map(m => m[1]);
    return {
      exports:       { functions, classes, constants: [], interfaces },
      imports:       { internal: allImports.filter(i => !i.startsWith("java.") && !i.startsWith("org.spring")), external: allImports.filter(i => i.startsWith("java.") || i.startsWith("org.spring")) },
      api_endpoints: endpoints,
      module_role:   classes[0] ? `Java class: ${classes[0]}` : "Java module",
    };
  }

  private static csharp(c: string): ParseResult {
    const classes    = matchAll(c, /(?:public|internal)\s+(?:partial\s+)?class\s+(\w+)/gm);
    const interfaces = matchAll(c, /(?:public|internal)\s+interface\s+(\w+)/gm);
    const functions  = matchAll(c, /(?:public|private|protected|internal)\s+(?:(?:static|async|virtual|override)\s+)*(?:\w+)\s+([A-Z]\w+)\s*\(/gm);
    const usings     = matchAll(c, /^using\s+([\w.]+);/gm);
    const ns         = (c.match(/^namespace\s+([\w.]+)/m) ?? [])[1] ?? "";
    return {
      exports:       { functions, classes, constants: [], interfaces },
      imports:       { internal: [], external: usings },
      api_endpoints: [],
      module_role:   `C# namespace: ${ns}`,
      extras:        { namespace: ns },
    };
  }

  private static cpp(c: string): ParseResult {
    const classes   = matchAll(c, /^class\s+(\w+)/gm);
    const functions = matchAll(c, /^\w[\w\s*&:<>]+\s+(\w+)\s*\([^)]*\)\s*(?:const\s*)?\{/gm)
      .filter(f => !["if", "for", "while", "switch"].includes(f));
    const includes  = matchAll(c, /#include\s+[<"]([^>"]+)[>"]/gm);
    const ns        = matchAll(c, /^namespace\s+(\w+)/gm);
    return {
      exports:       { functions, classes, constants: [] },
      imports:       { internal: includes.filter(i => !i.startsWith("std")), external: includes },
      api_endpoints: [],
      module_role:   ns.length ? `C++ namespace: ${ns.join(", ")}` : "C++ module",
    };
  }

  private static vue(c: string): ParseResult {
    const scriptMatch = c.match(/<script(?:\s+setup)?[^>]*>([\s\S]*?)<\/script>/);
    const script      = scriptMatch?.[1] ?? "";
    const jsResult    = this.javascript(script);
    const components  = matchAll(script, /import\s+(\w+)\s+from/gm);
    return {
      ...jsResult,
      exports:   { ...jsResult.exports, classes: components },
      module_role: "Vue SFC component",
      extras:    { is_setup: c.includes("<script setup") },
    };
  }

  private static javascript(c: string): ParseResult {
    const functions = [
      ...matchAll(c, /^(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z_]\w*)/gm),
      ...matchAll(c, /^(?:export\s+)?const\s+([a-zA-Z_]\w*)\s*=\s*(?:async\s*)?\(/gm),
    ];
    const classes   = matchAll(c, /^(?:export\s+)?class\s+(\w+)/gm);
    const constants = matchAll(c, /^export\s+(?:const|let)\s+([A-Z_][A-Z0-9_]*)\s*=/gm);
    const types     = matchAll(c, /^(?:export\s+)?(?:type|interface)\s+(\w+)/gm);
    const allImp    = matchAll(c, /^import\s+.*\s+from\s+['"]([^'"]+)['"]/gm);
    return {
      exports:       { functions, classes, constants, types },
      imports:       { internal: allImp.filter(i => i.startsWith(".")), external: allImp.filter(i => !i.startsWith(".")) },
      api_endpoints: [],
      module_role:   functions.length ? `TS/JS: ${functions.slice(0, 3).join(", ")}` : "TS/JS module",
    };
  }

  private static html(c: string): ParseResult {
    const ids     = matchAll(c, /\sid\s*=\s*["']([^"']+)/gm);
    const scripts = matchAll(c, /<script[^>]*src\s*=\s*["']([^"']+)/gm);
    const title   = (c.match(/<title>([^<]+)/) ?? ["", "HTML page"])[1];
    return {
      exports:       { functions: [], classes: ids, constants: [] },
      imports:       { internal: scripts.filter(s => !s.startsWith("http")), external: scripts.filter(s => s.startsWith("http")) },
      api_endpoints: [],
      module_role:   title,
    };
  }

  private static bash(c: string): ParseResult {
    const functions = matchAll(c, /^(?:function\s+)?([a-zA-Z_]\w*)\s*\(\s*\)\s*\{/gm);
    const constants = matchAll(c, /^export\s+([A-Z_]\w*)/gm);
    const sources   = matchAll(c, /^(?:source|\.)\s+([^\s]+)/gm);
    const descMatch = c.match(/^#\s*(.+)/m);
    const module_role = descMatch && !descMatch[1].startsWith("!") ? descMatch[1].trim() : "Bash script";
    return {
      exports:       { functions, classes: [], constants },
      imports:       { internal: sources, external: [] },
      api_endpoints: [],
      module_role,
    };
  }

  private static yaml(c: string): ParseResult {
    const top_keys = matchAll(c, /^([a-zA-Z][\w-]*)\s*:/gm).slice(0, 15);
    const kind     = (c.match(/^kind:\s*(\w+)/m) ?? [])[1];
    const name     = (c.match(/^\s+name:\s*([^\s]+)/m) ?? [])[1];
    const ns       = (c.match(/^\s+namespace:\s*([^\s]+)/m) ?? [])[1];
    return {
      exports:       { functions: [], classes: kind ? [kind] : [], constants: top_keys },
      imports:       { internal: [], external: [] },
      api_endpoints: [],
      module_role:   kind
        ? `K8s ${kind}: ${name ?? "unnamed"} [ns: ${ns ?? "default"}]`
        : `YAML: ${top_keys.slice(0, 3).join(", ")}`,
      extras: { kind, name, namespace: ns },
    };
  }

  private static json(c: string, filePath: string): ParseResult {
    try {
      const obj    = JSON.parse(c) as Record<string, unknown>;
      const keys   = Object.keys(obj).slice(0, 15);
      const isPkg  = path.basename(filePath) === "package.json";
      const isTsc  = path.basename(filePath) === "tsconfig.json";
      const isApi  = "openapi" in obj || "swagger" in obj;
      const role   = isPkg
        ? `npm: ${obj["name"] ?? "unnamed"} v${obj["version"] ?? "?"}`
        : isTsc  ? "TypeScript config"
        : isApi  ? `OpenAPI: ${(obj["info"] as Record<string, unknown>)?.["title"] ?? "unnamed"}`
        : `JSON: ${keys.slice(0, 3).join(", ")}`;
      return {
        exports:       { functions: [], classes: [], constants: keys },
        imports:       { internal: [], external: [] },
        api_endpoints: isApi ? Object.keys((obj["paths"] as Record<string, unknown>) ?? {}) : [],
        module_role:   role,
      };
    } catch {
      return { exports: EMPTY_EXPORTS(), imports: EMPTY_IMPORTS(), api_endpoints: [], module_role: "JSON (parse error)" };
    }
  }

  private static toml(c: string): ParseResult {
    const sections = matchAll(c, /^\[([^\]]+)\]/gm);
    return {
      exports:       { functions: [], classes: [], constants: sections },
      imports:       { internal: [], external: [] },
      api_endpoints: [],
      module_role:   `TOML: [${sections.slice(0, 4).join(", ")}]`,
    };
  }

  private static dockerfile(c: string): ParseResult {
    const froms   = [...c.matchAll(/^FROM\s+([^\s]+)(?:\s+AS\s+(\w+))?/gim)]
      .map(m => `${m[1]}${m[2] ? ` AS ${m[2]}` : ""}`);
    const exposes = matchAll(c, /^EXPOSE\s+(\d+)/gim);
    return {
      exports:       { functions: [], classes: [], constants: exposes.map(p => `PORT_${p}`) },
      imports:       { internal: [], external: froms },
      api_endpoints: exposes.map(p => `EXPOSE ${p}`),
      module_role:   `Dockerfile: ${froms.length} stage(s) — ${froms.at(-1) ?? "unknown base"}`,
      extras:        { base_images: froms, exposed_ports: exposes },
    };
  }

  private static terraform(c: string): ParseResult {
    const resources = [...c.matchAll(/^resource\s+"([^"]+)"\s+"([^"]+)"/gm)].map(m => `${m[1]}.${m[2]}`);
    const variables = matchAll(c, /^variable\s+"([^"]+)"/gm);
    const outputs   = matchAll(c, /^output\s+"([^"]+)"/gm);
    const modules   = matchAll(c, /^module\s+"([^"]+)"/gm);
    return {
      exports:       { functions: outputs, classes: modules, constants: variables },
      imports:       { internal: modules, external: resources },
      api_endpoints: [],
      module_role:   `Terraform: ${resources.length} resources, ${variables.length} vars`,
      extras:        { resources, variables, outputs },
    };
  }

  private static helm(c: string): ParseResult {
    const name    = (c.match(/^name:\s*([^\s]+)/m) ?? [])[1];
    const version = (c.match(/^version:\s*([^\s]+)/m) ?? [])[1];
    const deps    = matchAll(c, /^  - name:\s*([^\s]+)/gm);
    return {
      exports:       { functions: [], classes: [], constants: [] },
      imports:       { internal: [], external: deps },
      api_endpoints: [],
      module_role:   `Helm chart: ${name ?? "unnamed"} v${version ?? "?"}`,
      extras:        { chart_name: name, version, dependencies: deps },
    };
  }

  private static sql(c: string): ParseResult {
    const tables     = matchAll(c, /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"]?(\w+)[`"]?/gi);
    const procedures = matchAll(c, /CREATE\s+(?:OR\s+REPLACE\s+)?(?:PROCEDURE|FUNCTION)\s+[`"]?(\w+)[`"]?/gi);
    const indexes    = matchAll(c, /CREATE\s+(?:UNIQUE\s+)?INDEX\s+[`"]?(\w+)[`"]?/gi);
    return {
      exports:       { functions: procedures, classes: tables, constants: indexes },
      imports:       { internal: [], external: [] },
      api_endpoints: [],
      module_role:   tables.length ? `SQL migration: [${tables.join(", ")}]` : "SQL script",
    };
  }

  private static nginx(c: string): ParseResult {
    const servers   = [...c.matchAll(/server_name\s+([^;]+);/g)].map(m => m[1].trim());
    const locations = matchAll(c, /location\s+([^\s{]+)\s*\{/gm);
    const upstreams = matchAll(c, /upstream\s+(\w+)\s*\{/gm);
    return {
      exports:       { functions: locations, classes: upstreams, constants: [] },
      imports:       { internal: [], external: [] },
      api_endpoints: locations,
      module_role:   `Nginx: [${servers.join(", ")}]`,
    };
  }
}

// ────────────────────────────── CodeIndexer ───────────────────────────────

const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "__pycache__", ".tox",
  "vendor", "target", "bin", "obj", ".terraform", ".pytest_cache",
  "coverage", ".nyc_output", "browsers", ".test-reports",
]);

export class CodeIndexer {
  private readonly indexPath: string;
  private readonly metaPath:  string;
  private index:              ProjectIndex;

  constructor(
    private readonly projectRoot: string,
    private readonly indexDir:    string,
  ) {
    this.indexPath = path.join(indexDir, "index.json");
    this.metaPath  = path.join(indexDir, "meta.json");
    this.index     = this.loadOrCreate();
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  private loadOrCreate(): ProjectIndex {
    if (fs.existsSync(this.indexPath)) {
      try {
        return JSON.parse(fs.readFileSync(this.indexPath, "utf-8")) as ProjectIndex;
      } catch (err) {
        log.warn("corrupt index.json, starting fresh", err);
      }
    }
    return {
      meta: {
        project_name:    path.basename(this.projectRoot),
        detected_stacks: [],
        active_profiles: [],
        detected_at:     new Date().toISOString(),
        index_version:   "4.0",
      },
      files:            {},
      symbol_table:     {},
      dependency_graph: {},
    };
  }

  private persist(): void {
    fs.mkdirSync(this.indexDir, { recursive: true });
    fs.writeFileSync(this.indexPath, JSON.stringify(this.index, null, 2));
    fs.writeFileSync(this.metaPath,  JSON.stringify(this.index.meta, null, 2));
  }

  private shouldIgnore(fp: string): boolean {
    return fp.split(path.sep).some(p => IGNORED_DIRS.has(p));
  }

  private hash(content: string): string {
    return crypto.createHash("sha256").update(content).digest("hex").slice(0, 7);
  }

  private updateSymbols(relPath: string, fi: FileIndex): void {
    const symbols = [
      ...fi.exports.functions,
      ...fi.exports.classes,
      ...fi.exports.constants,
    ];
    for (const sym of symbols) {
      const paths = this.index.symbol_table[sym] ?? [];
      if (!paths.includes(relPath)) paths.push(relPath);
      this.index.symbol_table[sym] = paths;
    }
  }

  private rebuildSymbols(): void {
    this.index.symbol_table = {};
    for (const [fp, fi] of Object.entries(this.index.files)) {
      this.updateSymbols(fp, fi);
    }
  }

  private walk(dir: string, cb: (absPath: string) => void): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (IGNORED_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        this.walk(full, cb);
      } else {
        cb(full);
      }
    }
  }

  // ── Public API ───────────────────────────────────────────────────────────

  detectStacks(rootDir = this.projectRoot): { primary_backend?: string; primary_frontend?: string; stacks: string[] } {
    const stacks   = new Set<string>();
    const profiles = new Set<string>();
    let fe: string | undefined;
    let be: string | undefined;

    this.walk(rootDir, absPath => {
      const basename = path.basename(absPath);
      const ext      = path.extname(absPath).toLowerCase();
      const mapped   = EXTENSION_MAP[ext];

      if (mapped) {
        stacks.add(mapped.language);
        profiles.add(mapped.profile);
        if (!fe && ["vue", "react", "javascript", "html"].includes(mapped.language)) fe = mapped.language;
        if (!be && ["python", "go", "java", "csharp", "cpp"].includes(mapped.language))  be = mapped.language;
      }
      if (basename === "Dockerfile" || basename.startsWith("Dockerfile.")) {
        stacks.add("dockerfile"); profiles.add("config-dockerfile");
      }
      if (basename === "Chart.yaml") {
        stacks.add("helm"); profiles.add("infra-helm");
      }
    });

    const meta: ProjectMeta = {
      project_name:    path.basename(rootDir),
      detected_stacks: [...stacks],
      active_profiles: [...profiles],
      primary_frontend: fe,
      primary_backend:  be,
      detected_at:     new Date().toISOString(),
      index_version:   "4.0",
    };
    this.index.meta = meta;
    this.persist();
    log.info("stacks detected", { stacks: [...stacks] });
    return { primary_backend: be, primary_frontend: fe, stacks: [...stacks] };
  }

  indexFile(filePath: string): FileIndex | null {
    const abs = path.isAbsolute(filePath) ? filePath : path.join(this.projectRoot, filePath);
    if (!fs.existsSync(abs) || this.shouldIgnore(abs)) return null;

    let content: string;
    try {
      content = fs.readFileSync(abs, "utf-8");
    } catch (err) {
      log.warn("cannot read file", { path: abs, err });
      return null;
    }

    const rel      = path.relative(this.projectRoot, abs);
    const hash     = this.hash(content);
    const existing = this.index.files[rel];

    if (existing?.last_hash === hash) return existing;   // unchanged — skip re-parse

    const { language, profile } = detectLanguage(abs, content);
    const parsed                = LanguageParser.parse(abs, content, language);

    const fi: FileIndex = {
      path:          rel,
      language,
      profile,
      module_role:   parsed.module_role,
      exports:       parsed.exports,
      imports:       parsed.imports,
      api_endpoints: parsed.api_endpoints,
      line_count:    content.split("\n").length,
      last_hash:     hash,
      last_modified: new Date().toISOString(),
      change_history: existing
        ? [...(existing.change_history ?? []).slice(-9), { hash: existing.last_hash, modified: existing.last_modified, summary: "updated" }]
        : [],
      extras: parsed.extras,
    };

    this.index.files[rel] = fi;
    this.updateSymbols(rel, fi);
    this.index.dependency_graph[rel] = fi.imports.internal;
    this.persist();

    log.debug("indexed", { path: rel, language });
    return fi;
  }

  /**
   * sync_index — 对比磁盘文件和索引记录，自动修复漂移。
   *
   * 处理三种情况：
   *   1. 磁盘有、索引没有 → 自动 index_file（新增）
   *   2. 索引有、磁盘没有 → 自动 remove_file（清理幽灵记录）
   *   3. 文件改了但没更新索引 → hash 不同时自动 re-index
   *
   * 建议在每次任务开始时调用一次，确保索引和磁盘一致。
   */
  syncIndex(rootDir = this.projectRoot): {
    added:   string[];
    removed: string[];
    updated: string[];
    skipped: number;
    duration_ms: number;
  } {
    const start   = Date.now();
    const added:   string[] = [];
    const updated: string[] = [];
    const onDisk  = new Set<string>();

    // 扫描磁盘上所有文件
    this.walk(rootDir, abs => {
      const rel = path.relative(this.projectRoot, abs);
      onDisk.add(rel);

      const existing = this.index.files[rel];
      let content: string;
      try { content = fs.readFileSync(abs, "utf-8"); } catch { return; }

      const hash = this.hash(content);

      if (!existing) {
        // 磁盘有、索引没有 → 新增
        const result = this.indexFile(abs);
        if (result) added.push(rel);
      } else if (existing.last_hash !== hash) {
        // hash 变了 → 更新
        const result = this.indexFile(abs);
        if (result) updated.push(rel);
      }
      // hash 相同 → 跳过（skipped 计入最终统计）
    });

    // 索引有、磁盘没有 → 清理幽灵记录
    const removed: string[] = [];
    for (const rel of Object.keys(this.index.files)) {
      if (!onDisk.has(rel)) {
        delete this.index.files[rel];
        removed.push(rel);
      }
    }

    if (removed.length > 0) {
      this.rebuildSymbols();
    }

    this.persist();

    const total   = onDisk.size;
    const changed = added.length + updated.length + removed.length;
    log.info("sync_index complete", { added: added.length, removed: removed.length, updated: updated.length, total });

    return {
      added,
      removed,
      updated,
      skipped: total - added.length - updated.length,
      duration_ms: Date.now() - start,
    };
  }

  indexAll(rootDir = this.projectRoot): { indexed: number; errors: number } {
    let indexed = 0;
    let errors  = 0;
    this.walk(rootDir, abs => {
      const result = this.indexFile(abs);
      if (result) {
        indexed++;
      } else if (path.extname(abs)) {
        errors++;
      }
    });
    log.info("index_all complete", { indexed, errors });
    return { indexed, errors };
  }

  // ── Hard truncation limits (prevents any single MCP call from bloating context) ──
  // Every array returned by a public method goes through cap() or capArr().
  // The "+N more" suffix tells Agent exactly how much was cut, so it can
  // request specific items via search_symbol / find_usages if really needed.

  private static readonly LIMITS = {
    query_results:   10,   // max files returned by queryIndex
    functions:       10,   // max function names in exports
    classes:          8,   // max class names in exports
    constants:        8,   // max constant names in exports
    api_endpoints:    8,   // max API routes
    imported_by:      5,   // max reverse-dependency files
    search_results:  10,   // max symbol search hits
    list_exports:    30,   // max rows from listExports (filtered, so more is ok)
    find_usages:     10,   // max usages
    stacks:          20,   // effectively unlimited — stack names are tiny
  } as const;

  /** Truncate array and append a "+N more" sentinel string when cut. */
  private cap<T>(arr: T[], limit: number): T[] | [...T[], string] {
    if (arr.length <= limit) return arr;
    return [...arr.slice(0, limit), `+${arr.length - limit} more`] as [...T[], string];
  }

  /** Apply cap to a string array, returns string[] always (sentinel is a string). */
  private capStr(arr: string[], limit: number): string[] {
    if (arr.length <= limit) return arr;
    return [...arr.slice(0, limit), `+${arr.length - limit} more`];
  }

  // ── Public query methods ────────────────────────────────────────────────

  /**
   * Lazy freshness check: if file on disk is newer than indexed version,
   * re-parse it before returning. Handles external edits without file watchers.
   */
  private ensureFresh(rel: string): FileIndex | null {
    const fi = this.index.files[rel];
    if (!fi) return null;

    const abs = path.join(this.projectRoot, rel);
    if (!fs.existsSync(abs)) {
      // File deleted — remove from index
      delete this.index.files[rel];
      this.rebuildSymbols();
      this.persist();
      log.debug("auto-removed stale index", { path: rel });
      return null;
    }

    try {
      const stat = fs.statSync(abs);
      const diskMtime = stat.mtimeMs;
      const indexedAt  = new Date(fi.last_modified).getTime();
      if (diskMtime > indexedAt) {
        log.debug("stale index detected, re-indexing", { path: rel });
        return this.indexFile(abs);
      }
    } catch {
      // stat failed — leave index as-is
    }
    return fi;
  }

  queryIndex(query: string, limit = 10): Array<{
    path: string; language: string; module_role: string; line_count: number; score: number;
  }> {
    const hardLimit = Math.min(limit, CodeIndexer.LIMITS.query_results);
    const q = query.toLowerCase();

    // Refresh stale entries encountered during query
    const validFiles = Object.values(this.index.files).filter(f => {
      const abs = path.join(this.projectRoot, f.path);
      if (!fs.existsSync(abs)) {
        delete this.index.files[f.path];
        return false;
      }
      return true;
    });

    return validFiles
      .map(f => {
        let score = 0;
        if (f.path.toLowerCase().includes(q))                           score += 10;
        if (f.module_role.toLowerCase().includes(q))                    score += 8;
        if (f.exports.functions.some(x => x.toLowerCase().includes(q))) score += 5;
        if (f.exports.classes.some(x => x.toLowerCase().includes(q)))   score += 5;
        if (f.language.toLowerCase().includes(q))                       score += 3;
        return { score, f };
      })
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, hardLimit)
      .map(x => ({
        path:        x.f.path,
        language:    x.f.language,
        module_role: x.f.module_role,
        line_count:  x.f.line_count,
        score:       x.score,
      }));
  }

  searchSymbol(symbol: string): Array<{ file: string; role: string; kind: string }> {
    const results: Array<{ file: string; role: string; kind: string }> = [];
    for (const [fp, fi] of Object.entries(this.index.files)) {
      if (fi.exports.functions.includes(symbol))  results.push({ file: fp, role: fi.module_role, kind: "function" });
      if (fi.exports.classes.includes(symbol))    results.push({ file: fp, role: fi.module_role, kind: "class" });
      if (fi.exports.constants.includes(symbol))  results.push({ file: fp, role: fi.module_role, kind: "constant" });
    }
    // Cap total hits — if a symbol appears in 40 files, Agent only needs the top ones
    return results.slice(0, CodeIndexer.LIMITS.search_results);
  }

  getMeta(): { primary_backend?: string; primary_frontend?: string; stacks: string[] } {
    const m = this.index.meta;
    return {
      primary_backend:  m.primary_backend,
      primary_frontend: m.primary_frontend,
      stacks:           m.detected_stacks.slice(0, CodeIndexer.LIMITS.stacks),
    };
  }

  getFullMeta(): ProjectMeta { return this.index.meta; }
  getDependencyGraph(): Record<string, string[]> { return this.index.dependency_graph; }

  getFileSummary(
    filePath: string,
    fields: Array<"exports" | "imports" | "api_endpoints" | "extras" | "history"> = [],
  ): Record<string, unknown> | null {
    const rel = path.isAbsolute(filePath) ? path.relative(this.projectRoot, filePath) : filePath;
    const fi  = this.ensureFresh(rel) ?? this.index.files[rel];
    if (!fi) return null;

    const base: Record<string, unknown> = {
      path:        fi.path,
      language:    fi.language,
      profile:     fi.profile,
      module_role: fi.module_role,
      line_count:  fi.line_count,
    };

    if (fields.includes("exports")) {
      // Apply per-kind caps so a file with 80 functions doesn't blow up context
      base["exports"] = {
        functions:  this.capStr(fi.exports.functions,  CodeIndexer.LIMITS.functions),
        classes:    this.capStr(fi.exports.classes,    CodeIndexer.LIMITS.classes),
        constants:  this.capStr(fi.exports.constants,  CodeIndexer.LIMITS.constants),
      };
    }
    if (fields.includes("imports")) {
      // imports are usually small but cap anyway for safety
      base["imports"] = {
        internal: fi.imports.internal.slice(0, 20),
        external: fi.imports.external.slice(0, 20),
      };
    }
    if (fields.includes("api_endpoints"))
      base["api_endpoints"] = this.capStr(fi.api_endpoints, CodeIndexer.LIMITS.api_endpoints);
    if (fields.includes("extras"))
      base["extras"] = fi.extras;
    if (fields.includes("history"))
      base["history"] = fi.change_history?.slice(-3) ?? [];   // last 3 only

    return base;
  }

  /**
   * get_context — single pre-coding call.
   * All arrays are hard-capped. If a file has 80 exported functions,
   * Agent gets the first 10 + "+70 more" and knows to use search_symbol
   * for the rest rather than pulling everything into context.
   */
  getContext(filePath: string): {
    path: string; language: string; profile: string; module_role: string;
    line_count: number;
    exports: { functions: string[]; classes: string[]; constants: string[] };
    api_endpoints: string[];
    imported_by: string[];
  } | null {
    const rel = path.isAbsolute(filePath) ? path.relative(this.projectRoot, filePath) : filePath;
    const fi  = this.ensureFresh(rel) ?? this.index.files[rel];
    if (!fi) return null;

    const imported_by = Object.entries(this.index.files)
      .filter(([, f]) => f.imports.internal.some(i => i.includes(rel.replace(/\.[^.]+$/, ""))))
      .map(([p]) => p);

    return {
      path:         fi.path,
      language:     fi.language,
      profile:      fi.profile,
      module_role:  fi.module_role,
      line_count:   fi.line_count,
      exports: {
        functions:  this.capStr(fi.exports.functions, CodeIndexer.LIMITS.functions),
        classes:    this.capStr(fi.exports.classes,   CodeIndexer.LIMITS.classes),
        constants:  this.capStr(fi.exports.constants, CodeIndexer.LIMITS.constants),
      },
      api_endpoints: this.capStr(fi.api_endpoints, CodeIndexer.LIMITS.api_endpoints),
      imported_by:   this.capStr(imported_by,       CodeIndexer.LIMITS.imported_by),
    };
  }

  removeFile(filePath: string): void {
    const rel = path.isAbsolute(filePath) ? path.relative(this.projectRoot, filePath) : filePath;
    if (this.index.files[rel]) {
      delete this.index.files[rel];
      this.rebuildSymbols();
      this.persist();
      log.info("removed from index", { path: rel });
    }
  }

  listExports(language?: string, kind?: string): Array<{ symbol: string; kind: string; file: string; language: string }> {
    const results: Array<{ symbol: string; kind: string; file: string; language: string }> = [];
    const k = kind ?? "all";
    for (const [fp, fi] of Object.entries(this.index.files)) {
      if (language && fi.language !== language) continue;
      if (k === "all" || k === "function")  fi.exports.functions.forEach(s => results.push({ symbol: s, kind: "function",  file: fp, language: fi.language }));
      if (k === "all" || k === "class")     fi.exports.classes.forEach(s   => results.push({ symbol: s, kind: "class",     file: fp, language: fi.language }));
      if (k === "all" || k === "constant")  fi.exports.constants.forEach(s => results.push({ symbol: s, kind: "constant",  file: fp, language: fi.language }));
    }
    // Cap total — filtered results are more targeted so allow a bit more
    return results.slice(0, CodeIndexer.LIMITS.list_exports);
  }

  findUsages(module: string): Array<{ file: string; language: string }> {
    return Object.entries(this.index.files)
      .filter(([, fi]) => [...fi.imports.internal, ...fi.imports.external].some(i => i.includes(module)))
      .map(([fp, fi]) => ({ file: fp, language: fi.language }))
      .slice(0, CodeIndexer.LIMITS.find_usages);
  }
}
