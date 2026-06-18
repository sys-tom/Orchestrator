/**
 * E2E Testing Module v4
 * Playwright-based browser automation.
 */

import * as fs    from "fs";
import * as path  from "path";
import { exec }   from "../utils/executor.js";
import { Logger } from "../utils/logger.js";

const log = new Logger("e2e");

// ─────────────────────────────── Types ────────────────────────────────────

export type StepAction =
  | "navigate" | "click" | "fill"
  | "assert_text" | "assert_visible" | "assert_url"
  | "screenshot" | "wait";

export interface TestStep {
  action:     StepAction;
  selector?:  string;
  value?:     string;
  expected?:  string;
  timeout_ms?: number;
}

export interface TestScenario {
  id:               string;
  name:             string;
  page_url:         string;
  steps:            TestStep[];
  expected_outcome: string;
  tags?:            string[];
  priority?:        "high" | "medium" | "low";
}

export interface TestResult {
  scenario_id:     string;
  scenario_name:   string;
  status:          "passed" | "failed" | "skipped" | "error";
  duration_ms:     number;
  steps_passed:    number;
  steps_failed:    number;
  error_message?:  string;
  screenshot_path?: string;
}

export interface TestReport {
  run_id:           string;
  base_url:         string;
  started_at:       string;
  finished_at:      string;
  duration_ms:      number;
  total_scenarios:  number;
  passed:           number;
  failed:           number;
  skipped:          number;
  coverage_score:   number;
  results:          TestResult[];
  pages_tested:     string[];
  report_html_path: string;
  report_json_path: string;
}

// ─────────────────────────── Script Generation ────────────────────────────

function generateStepCode(
  step:      TestStep,
  index:     number,
  scenarioId:string,
  reportDir: string,
  baseUrl:   string,
): string {
  const t   = step.timeout_ms ?? 10_000;
  const sel = JSON.stringify(step.selector ?? "");
  const val = JSON.stringify(step.value    ?? "");
  const exp = JSON.stringify(step.expected ?? "");
  const url = JSON.stringify(
    step.value?.startsWith("http") ? step.value : baseUrl + (step.value ?? ""),
  );

  switch (step.action) {
    case "navigate":       return `si=${index}; await page.goto(${url},{waitUntil:'networkidle',timeout:${t}});`;
    case "click":          return `si=${index}; await page.locator(${sel}).click({timeout:${t}});`;
    case "fill":           return `si=${index}; await page.locator(${sel}).fill(${val},{timeout:${t}});`;
    case "assert_text":    return `si=${index}; await expect(page.locator(${sel})).toContainText(${exp},{timeout:${t}});`;
    case "assert_visible": return `si=${index}; await expect(page.locator(${sel})).toBeVisible({timeout:${t}});`;
    case "assert_url":     return `si=${index}; await expect(page).toHaveURL(${exp},{timeout:${t}});`;
    case "screenshot":     return `si=${index}; await page.screenshot({path:path.join(${JSON.stringify(reportDir)},\`${scenarioId}-step-${index}-\${Date.now()}.png\`),fullPage:true});`;
    case "wait":           return `si=${index}; await page.waitForTimeout(${step.timeout_ms ?? 1_000});`;
    default:               return `si=${index}; /* unsupported action: ${step.action} */`;
  }
}

function generateTestScript(
  scenarios: TestScenario[],
  baseUrl:   string,
  reportDir: string,
): string {
  const tests = scenarios.map(s => `
test(${JSON.stringify(s.name)}, async ({ page }) => {
  let si = 0;
  try {
    ${s.steps.map((step, i) => generateStepCode(step, i, s.id, reportDir, baseUrl)).join("\n    ")}
  } catch (err) {
    const shot = path.join(${JSON.stringify(reportDir)}, \`${s.id}-failure-\${Date.now()}.png\`);
    await page.screenshot({ path: shot, fullPage: true });
    throw new Error(\`Step \${si}: \${err.message}\`);
  }
});`).join("\n");

  return `const { test, expect } = require('@playwright/test');\nconst path = require('path');\n${tests}\n`;
}

function generatePlaywrightConfig(reportDir: string, baseUrl: string): string {
  return `
const { defineConfig, devices } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './e2e-tests',
  fullyParallel: false,
  retries: 1,
  workers: 1,
  reporter: [
    ['html', { outputFolder: ${JSON.stringify(path.join(reportDir, "html"))}, open: 'never' }],
    ['json', { outputFile: ${JSON.stringify(path.join(reportDir, "results.json"))} }],
  ],
  use: {
    baseURL: ${JSON.stringify(baseUrl)},
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
`;
}

// ──────────────────────────── Test Runner ────────────────────────────────

function parsePlaywrightReport(
  jsonPath:  string,
  scenarios: TestScenario[],
  stderr:    string,
): { results: TestResult[]; passed: number; failed: number; skipped: number; pages: Set<string> } {
  const results: TestResult[] = [];
  let passed  = 0;
  let failed  = 0;
  let skipped = 0;
  const pages = new Set<string>();

  if (!fs.existsSync(jsonPath)) {
    // Playwright not available or crashed — surface all as error
    for (const s of scenarios) {
      results.push({
        scenario_id:   s.id,
        scenario_name: s.name,
        status:        "error",
        duration_ms:   0,
        steps_passed:  0,
        steps_failed:  s.steps.length,
        error_message: `Playwright unavailable: ${stderr.slice(0, 300)}`,
      });
      failed++;
    }
    return { results, passed, failed, skipped, pages };
  }

  try {
    const report = JSON.parse(fs.readFileSync(jsonPath, "utf-8")) as {
      suites?: Array<{
        specs?: Array<{
          title: string;
          tests?: Array<{
            status?: string;
            results?: Array<{
              duration?: number;
              error?: { message?: string };
              attachments?: Array<{ name: string; path?: string }>;
            }>;
          }>;
        }>;
      }>;
    };

    for (const suite of report.suites ?? []) {
      for (const spec of suite.specs ?? []) {
        const scenario  = scenarios.find(s => s.name === spec.title);
        const testRun   = spec.tests?.[0];
        const result0   = testRun?.results?.[0];
        const rawStatus = testRun?.status ?? "failed";
        const status: TestResult["status"] =
          rawStatus === "passed" ? "passed" :
          rawStatus === "skipped" ? "skipped" : "failed";

        results.push({
          scenario_id:     scenario?.id ?? spec.title,
          scenario_name:   spec.title,
          status,
          duration_ms:     result0?.duration ?? 0,
          steps_passed:    status === "passed" ? (scenario?.steps.length ?? 0) : 0,
          steps_failed:    status === "failed" ? 1 : 0,
          error_message:   result0?.error?.message,
          screenshot_path: result0?.attachments?.find(a => a.name === "screenshot")?.path,
        });

        if (status === "passed")  passed++;
        else if (status === "failed") failed++;
        else skipped++;

        scenario?.steps
          .filter(st => st.action === "navigate")
          .forEach(st => pages.add(st.value ?? ""));
      }
    }
  } catch (err) {
    log.warn("failed to parse playwright report", err);
  }

  return { results, passed, failed, skipped, pages };
}

export async function runTests(
  scenarios:   TestScenario[],
  baseUrl:     string,
  reportDir:   string,
  timeout_ms = 120_000,
): Promise<TestReport> {
  const runId    = `run-${Date.now()}`;
  const startedAt = new Date().toISOString();
  const testDir  = path.join(reportDir, "e2e-tests");
  const jsonPath = path.join(reportDir, "results.json");
  const htmlPath = path.join(reportDir, "html", "index.html");

  fs.mkdirSync(testDir,   { recursive: true });
  fs.mkdirSync(reportDir, { recursive: true });

  const configPath = path.join(reportDir, "playwright.config.js");
  fs.writeFileSync(configPath,                    generatePlaywrightConfig(reportDir, baseUrl));
  fs.writeFileSync(path.join(testDir, "scenarios.spec.js"), generateTestScript(scenarios, baseUrl, reportDir));

  log.info("running playwright tests", { scenarios: scenarios.length, baseUrl });
  const pw = await exec("npx", ["playwright", "test", "--config", configPath], {
    cwd:     reportDir,
    timeout: timeout_ms,
  });

  const { results, passed, failed, skipped, pages } =
    parsePlaywrightReport(jsonPath, scenarios, pw.stderr);

  // Write full report to disk (for get_report tool and HTML viewer)
  const fullReport: TestReport = {
    run_id:           runId,
    base_url:         baseUrl,
    started_at:       startedAt,
    finished_at:      new Date().toISOString(),
    duration_ms:      results.reduce((s, r) => s + r.duration_ms, 0),
    total_scenarios:  scenarios.length,
    passed,
    failed,
    skipped,
    coverage_score:   scenarios.length > 0 ? Math.round((passed / scenarios.length) * 100) : 0,
    results,
    pages_tested:     [...pages],
    report_html_path: htmlPath,
    report_json_path: jsonPath,
  };
  fs.writeFileSync(path.join(reportDir, `report-${runId}.json`), JSON.stringify(fullReport, null, 2));

  // Return slim version to Agent — failed scenarios first (most actionable),
  // passed scenarios omitted from inline context (they're in the file if needed).
  // error_message truncated to 300 chars — stack traces don't help Agent fix UI bugs.
  const MAX_INLINE_RESULTS = 20;
  const failedResults  = results.filter(r => r.status === "failed" || r.status === "error");
  const passedResults  = results.filter(r => r.status === "passed");
  const shownFailed    = failedResults.slice(0, MAX_INLINE_RESULTS).map(r => ({
    scenario_id:     r.scenario_id,
    scenario_name:   r.scenario_name,
    status:          r.status,
    error_message:   r.error_message?.slice(0, 300),
    screenshot_path: r.screenshot_path,
    steps_failed:    r.steps_failed,
  }));

  const slimReport = {
    run_id:          runId,
    coverage_score:  fullReport.coverage_score,
    total_scenarios: scenarios.length,
    passed,
    failed,
    skipped,
    pages_tested:    [...pages],
    // Only failed details inline — passed list is just a count
    failed_details:  shownFailed,
    passed_scenarios:passedResults.map(r => r.scenario_name),
    ...(failedResults.length > MAX_INLINE_RESULTS
      ? { truncated: `+${failedResults.length - MAX_INLINE_RESULTS} more failures — see ${jsonPath}` }
      : {}),
    report_json_path: jsonPath,
    report_html_path: htmlPath,
  };

  log.info("test run complete", { run_id: runId, passed, failed, coverage: fullReport.coverage_score });
  return slimReport;
}

export async function takeScreenshot(
  url:       string,
  outputPath:string,
  fullPage = true,
): Promise<{ path: string; success: boolean; error?: string }> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const args = [
    "playwright", "screenshot",
    "--browser=chromium",
    ...(fullPage ? ["--full-page"] : []),
    url,
    outputPath,
  ];
  const r = await exec("npx", args, { timeout: 30_000 });
  return { path: outputPath, success: r.success, error: r.success ? undefined : r.stderr.slice(0, 300) };
}
