/**
 * Skill Loader Module v4
 *
 * Serves skill files on-demand so Agents only load what they need.
 * Tracks which skills are "in session" to prevent duplicate injection.
 *
 * Tools exposed:
 *   skill_get_kernel        → always returns KERNEL.md
 *   skill_get_role          → returns a role card (pm/dev/ops/qa)
 *   skill_get_profile       → returns a profile (min or full)
 *   skill_list              → lists available skills with sizes
 *   skill_recommend         → recommends what to load given a context
 */

import * as fs    from "fs";
import * as path  from "path";
import { Logger } from "../utils/logger.js";

const log = new Logger("skill-loader");

// ─────────────────────────────── Types ────────────────────────────────────

export type ProfileTier = "min" | "full";

export interface SkillMeta {
  name:       string;
  path:       string;
  category:   "kernel" | "role" | "profile-min" | "profile-full";
  lines:      number;
  tokens_est: number;   // rough estimate: lines × 12
}

export interface LoadRecommendation {
  must_load:    string[];   // always required
  should_load:  string[];   // role-specific
  optional:     string[];   // only if needed
  skip:         string[];   // explicitly not needed for this context
  total_tokens_est: number;
}

// ─────────────────────────── SkillLoader ──────────────────────────────────

export class SkillLoader {
  private readonly skillsRoot: string;

  constructor(projectRoot: string) {
    // SKILL_ROOT env var = the Orchestrator framework's skills/ directory
    // This must be separate from PROJECT_ROOT (which is the user's business project).
    // If SKILL_ROOT is not set, fall back to projectRoot/skills (works when
    // Orchestrator itself is the workspace, e.g. during development).
    this.skillsRoot = process.env["SKILL_ROOT"] ?? path.join(projectRoot, "skills");
    log.info("skill-loader init", { skillsRoot: this.skillsRoot });
  }

  // ── Private helpers ──────────────────────────────────────────────────────

  private read(relativePath: string): string | null {
    const abs = path.join(this.skillsRoot, relativePath);
    if (!fs.existsSync(abs)) {
      log.warn("skill file not found", { path: abs });
      return null;
    }
    try {
      return fs.readFileSync(abs, "utf-8");
    } catch (err) {
      log.error("failed to read skill", err, { path: abs });
      return null;
    }
  }

  private stat(relativePath: string): SkillMeta | null {
    const abs  = path.join(this.skillsRoot, relativePath);
    if (!fs.existsSync(abs)) return null;
    try {
      const content = fs.readFileSync(abs, "utf-8");
      const lines   = content.split("\n").length;
      const name    = path.basename(relativePath, path.extname(relativePath));
      const category = relativePath.startsWith("kernel")        ? "kernel"
                     : relativePath.startsWith("roles")         ? "role"
                     : relativePath.includes("/min/")           ? "profile-min"
                     : "profile-full";
      return { name, path: relativePath, category, lines, tokens_est: lines * 12 };
    } catch {
      return null;
    }
  }

  private profilePath(language: string, tier: ProfileTier): string {
    return tier === "min"
      ? `profiles/min/${language}.min.md`
      : `profiles/${language}.md`;
  }

  // ── Public API ───────────────────────────────────────────────────────────

  /** Always returns KERNEL.md — the one file every session must load. */
  getKernel(): { content: string; meta: SkillMeta } | null {
    const rel     = "kernel/KERNEL.md";
    const content = this.read(rel);
    const meta    = this.stat(rel);
    if (!content || !meta) return null;
    log.debug("kernel loaded");
    return { content, meta };
  }

  /** Returns a role card. Each role card is ~15-25 lines. */
  getRole(role: "pm" | "dev" | "ops" | "qa"): { content: string; meta: SkillMeta } | null {
    const rel     = `roles/${role}.role.md`;
    const content = this.read(rel);
    const meta    = this.stat(rel);
    if (!content || !meta) return null;
    log.debug("role loaded", { role });
    return { content, meta };
  }

  /**
   * Returns a language profile.
   * @param language - e.g. "backend-python", "frontend-vue", "config-yaml"
   * @param tier     - "min" (default, ~8 lines) or "full" (~150 lines)
   */
  getProfile(language: string, tier: ProfileTier = "min"): { content: string; meta: SkillMeta; tier: ProfileTier } | null {
    const rel     = this.profilePath(language, tier);
    const content = this.read(rel);
    if (!content) {
      // Fall back: if min requested but doesn't exist, try full
      if (tier === "min") {
        const fullRel     = this.profilePath(language, "full");
        const fullContent = this.read(fullRel);
        const fullMeta    = this.stat(fullRel);
        if (fullContent && fullMeta) {
          log.warn("min profile not found, falling back to full", { language });
          return { content: fullContent, meta: fullMeta, tier: "full" };
        }
      }
      return null;
    }
    const meta = this.stat(rel);
    if (!meta) return null;
    log.debug("profile loaded", { language, tier, lines: meta.lines });
    return { content, meta, tier };
  }

  /**
   * bootstrap — single startup call that replaces get_meta + skill_recommend + skill_get_role.
   * Returns everything an Agent needs to begin a task in one round-trip:
   *   - project language stack (from meta.json)
   *   - what skills to load (recommendation)
   *   - the role card content itself
   *   - which min profiles to load next
   *
   * Agent still needs to call skill_get_profile() for each recommended profile,
   * but that's 1-3 small calls instead of 3 setup calls + N profile calls.
   */
  bootstrap(
    role: "pm" | "dev" | "ops" | "qa",
    metaJson: { primary_backend?: string; primary_frontend?: string; stacks: string[] },
    complexity: "simple" | "complex" = "simple",
  ): {
    role_card:         string;
    recommendation:    LoadRecommendation;
    profiles_to_load:  Array<{ language: string; tier: "min" | "full"; path: string }>;
    skip_profiles:     string[];
  } | null {
    const roleResult = this.getRole(role);
    if (!roleResult) return null;

    // Infer languages from meta
    const languages: string[] = [];
    if (metaJson.primary_backend)  languages.push(metaJson.primary_backend);
    if (metaJson.primary_frontend) languages.push(metaJson.primary_frontend);

    const rec = this.recommend(role, languages, complexity);

    // Map language names to profile identifiers
    const langToProfile: Record<string, string> = {
      python: "backend-python", go: "backend-go", java: "backend-java",
      csharp: "backend-csharp", cpp: "backend-cpp",
      vue: "frontend-vue", javascript: "frontend-javascript", react: "frontend-javascript",
      html: "frontend-html", bash: "scripting-bash",
    };

    const profilesToLoad = role === "dev"
      ? languages.slice(0, 3).map(lang => ({
          language: langToProfile[lang] ?? lang,
          tier:     (complexity === "complex" && languages.indexOf(lang) === 0 ? "full" : "min") as "min" | "full",
          path:     complexity === "complex" && languages.indexOf(lang) === 0
            ? `profiles/${langToProfile[lang] ?? lang}.md`
            : `profiles/min/${langToProfile[lang] ?? lang}.min.md`,
        }))
      : [];

    return {
      role_card:        roleResult.content,
      recommendation:   rec,
      profiles_to_load: profilesToLoad,
      skip_profiles:    rec.skip,
    };
  }

  /** slim skill_list — only returns name + category + token estimate, not full paths */
  listSlim(): Array<{ name: string; category: string; tokens_est: number }> {
    return this.listAll().map(m => ({
      name:       m.name,
      category:   m.category,
      tokens_est: m.tokens_est,
    }));
  }

  listAll(): SkillMeta[] {
    const results: SkillMeta[] = [];
    const scan = (dir: string, relBase: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const relPath = path.join(relBase, entry.name);
        if (entry.isDirectory()) {
          scan(path.join(dir, entry.name), relPath);
        } else if (entry.name.endsWith(".md")) {
          const meta = this.stat(relPath);
          if (meta) results.push(meta);
        }
      }
    };
    scan(this.skillsRoot, "");
    return results.sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
   * Recommends what to load given the agent role and languages involved.
   * Respects the loading budget defined in KERNEL §2.
   */
  recommend(
    role:      "pm" | "dev" | "ops" | "qa",
    languages: string[],
    complexity: "simple" | "complex" = "simple",
  ): LoadRecommendation {
    const must_load:   string[] = ["kernel/KERNEL.md", `roles/${role}.role.md`];
    const should_load: string[] = [];
    const optional:    string[] = [];
    const skip:        string[] = [];

    if (role === "dev") {
      // Load min profiles for involved languages (cap at 3)
      const profileLangs = languages.slice(0, 3);
      const extraLangs   = languages.slice(3);

      for (const lang of profileLangs) {
        const tier = complexity === "complex" && profileLangs.indexOf(lang) === 0 ? "full" : "min";
        should_load.push(`profiles/${tier === "min" ? "min/" + lang + ".min" : lang}.md`);
      }

      for (const lang of extraLangs) {
        skip.push(`profiles/${lang} (budget exceeded — load manually if needed)`);
      }

      // Remind about what dev doesn't need
      skip.push("roles/pm.role.md", "roles/ops.role.md", "roles/qa.role.md");
    } else {
      // PM, Ops, QA don't need any profiles
      for (const lang of languages) {
        skip.push(`profiles/${lang} (not needed for ${role} role)`);
      }
      skip.push(...(["pm","dev","ops","qa"] as const).filter(r => r !== role).map(r => `roles/${r}.role.md`));
    }

    const allToLoad = [...must_load, ...should_load];
    const total = allToLoad.reduce((sum, p) => {
      const m = this.stat(p);
      return sum + (m?.tokens_est ?? 0);
    }, 0);

    return { must_load, should_load, optional, skip, total_tokens_est: total };
  }
}
