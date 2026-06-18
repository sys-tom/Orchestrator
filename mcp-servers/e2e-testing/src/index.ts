#!/usr/bin/env node
/**
 * E2E Browser Testing MCP Server v4
 * Playwright-based browser automation for full E2E test execution.
 * Language-agnostic: tests the deployed app URL regardless of backend stack.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────── Types ────────────────────────────────────

interface TestScenario {
  id: string;
  name: string;
  page_url: string;
  steps: TestStep[];
  expected_outcome: string;
  tags?: string[];
}

interface TestStep {
  action: "navigate" | "click" | "fill" | "assert_text" | "assert_visible" | "assert_url" | "screenshot" | "wait";
  selector?: string;
  value?: string;
  expected?: string;
  timeout_ms?: number;
}

interface TestResult {
  scenario_id: string;
  scenario_name: string;
  status: "passed" | "failed" | "skipped" | "error";
  duration_ms: number;
  steps_passed: number;
  steps_failed: number;
  error_message?: string;
  screenshot_path?: string;
  video_path?: string;
  failure_step?: number;
}

interface TestReport {
  run_id: string;
  base_url: string;
  started_at: string;
  finished_at: string;
  duration_ms: number;
  total_scenarios: number;
  passed: number;
  failed: number;
  skipped: number;
  coverage_score: number; // 0-100
  results: TestResult[];
  pages_tested: string[];
  report_html_path: string;
  report_json_path: string;
}

// ──────────────────── Playwright Script Generator ─────────────────────────

function generatePlaywrightScript(
  scenarios: TestScenario[],
  baseUrl: string,
  reportDir: string,
  screenshotOnFailure = true,
  recordVideo = true
): string {
  const scenarioCode = scenarios.map(s => `
  test(${JSON.stringify(s.name)}, async ({ page }) => {
    const screenshotDir = ${JSON.stringify(reportDir)};
    let stepIndex = 0;
    try {
      ${s.steps.map((step, i) => generateStepCode(step, i, s.id, reportDir, baseUrl)).join("\n      ")}
    } catch (err) {
      const screenshotPath = path.join(screenshotDir, \`${s.id}-failure-\${Date.now()}.png\`);
      await page.screenshot({ path: screenshotPath, fullPage: true });
      throw new Error(\`Step \${stepIndex}: \${err.message} | screenshot: \${screenshotPath}\`);
    }
  });`).join("\n");

  return `
const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

${scenarioCode}
`;
}

function generateStepCode(step: TestStep, index: number, scenarioId: string, reportDir: string, baseUrl: string): string {
  const timeout = step.timeout_ms ?? 10000;
  switch (step.action) {
    case "navigate":
      return `stepIndex = ${index}; await page.goto(${JSON.stringify(step.value?.startsWith("http") ? step.value : baseUrl + step.value)}, { waitUntil: 'networkidle', timeout: ${timeout} });`;
    case "click":
      return `stepIndex = ${index}; await page.locator(${JSON.stringify(step.selector)}).click({ timeout: ${timeout} });`;
    case "fill":
      return `stepIndex = ${index}; await page.locator(${JSON.stringify(step.selector)}).fill(${JSON.stringify(step.value ?? "")}, { timeout: ${timeout} });`;
    case "assert_text":
      return `stepIndex = ${index}; await expect(page.locator(${JSON.stringify(step.selector)})).toContainText(${JSON.stringify(step.expected ?? "")}, { timeout: ${timeout} });`;
    case "assert_visible":
      return `stepIndex = ${index}; await expect(page.locator(${JSON.stringify(step.selector)})).toBeVisible({ timeout: ${timeout} });`;
    case "assert_url":
      return `stepIndex = ${index}; await expect(page).toHaveURL(${JSON.stringify(step.expected ?? "")}, { timeout: ${timeout} });`;
    case "screenshot":
      return `stepIndex = ${index}; await page.screenshot({ path: path.join(${JSON.stringify(reportDir)}, \`${scenarioId}-step-${index}-\${Date.now()}.png\`), fullPage: true });`;
    case "wait":
      return `stepIndex = ${index}; await page.waitForTimeout(${step.timeout_ms ?? 1000});`;
    default:
      return `stepIndex = ${index}; /* unknown action: ${step.action} */`;
  }
}

function generatePlaywrightConfig(reportDir: string, baseUrl: string, recordVideo: boolean): string {
  return `
const { defineConfig, devices } = require('@playwright/test');
module.exports = defineConfig({
  testDir: './e2e-tests',
  fullyParallel: false,
  retries: 1,
  workers: 1,
  reporter: [
    ['html', { outputFolder: '${reportDir}/html', open: 'never' }],
    ['json', { outputFile: '${reportDir}/results.json' }],
    ['list']
  ],
  use: {
    baseURL: '${baseUrl}',
    headless: true,
    screenshot: 'only-on-failure',
    ${recordVideo ? "video: 'on-first-retry'," : ""}
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});
`;
}

// ──────────────────────────── Test Runner ─────────────────────────────────

function runPlaywrightTests(
  scenarios: TestScenario[],
  baseUrl: string,
  reportDir: string,
  timeout_ms = 120000
): TestReport {
  const runId = `run-${Date.now()}`;
  const startedAt = new Date().toISOString();
  const testDir = path.join(reportDir, "e2e-tests");

  fs.mkdirSync(testDir, { recursive: true });
  fs.mkdirSync(reportDir, { recursive: true });

  // Write playwright config
  fs.writeFileSync(
    path.join(reportDir, "playwright.config.js"),
    generatePlaywrightConfig(reportDir, baseUrl, true)
  );

  // Write test file
  const testScript = generatePlaywrightScript(scenarios, baseUrl, reportDir);
  fs.writeFileSync(path.join(testDir, "scenarios.spec.js"), testScript);

  // Run playwright
  const result = spawnSync(
    "npx",
    ["playwright", "test", "--config", path.join(reportDir, "playwright.config.js")],
    {
      timeout: timeout_ms,
      encoding: "utf-8",
      cwd: reportDir,
    }
  );

  // Parse results
  const results: TestResult[] = [];
  const jsonReportPath = path.join(reportDir, "results.json");
  const htmlReportPath = path.join(reportDir, "html/index.html");

  let passed = 0, failed = 0, skipped = 0;
  const pagesTested = new Set<string>();

  if (fs.existsSync(jsonReportPath)) {
    try {
      const report = JSON.parse(fs.readFileSync(jsonReportPath, "utf-8"));
      for (const suite of report.suites ?? []) {
        for (const spec of suite.specs ?? []) {
          const scenario = scenarios.find(s => s.name === spec.title);
          const testResult = spec.tests?.[0];
          const status: TestResult["status"] = testResult?.status === "passed" ? "passed"
            : testResult?.status === "skipped" ? "skipped"
            : "failed";

          results.push({
            scenario_id: scenario?.id ?? spec.title,
            scenario_name: spec.title,
            status,
            duration_ms: testResult?.results?.[0]?.duration ?? 0,
            steps_passed: status === "passed" ? (scenario?.steps.length ?? 0) : 0,
            steps_failed: status === "failed" ? 1 : 0,
            error_message: testResult?.results?.[0]?.error?.message,
            screenshot_path: testResult?.results?.[0]?.attachments?.find((a: any) => a.name === "screenshot")?.path,
            video_path: testResult?.results?.[0]?.attachments?.find((a: any) => a.name === "video")?.path,
          });

          if (status === "passed") passed++;
          else if (status === "failed") failed++;
          else skipped++;

          if (scenario) scenario.steps.filter(s => s.action === "navigate").forEach(s => pagesTested.add(s.value ?? ""));
        }
      }
    } catch (e) {
      // Fallback: infer from process result
    }
  }

  if (results.length === 0) {
    // Playwright not installed or failed to run
    for (const scenario of scenarios) {
      results.push({
        scenario_id: scenario.id,
        scenario_name: scenario.name,
        status: "error",
        duration_ms: 0,
        steps_passed: 0,
        steps_failed: scenario.steps.length,
        error_message: "Playwright not available or test execution failed: " + (result.stderr ?? "").slice(0, 300),
      });
      failed++;
    }
  }

  const finishedAt = new Date().toISOString();
  const totalDuration = results.reduce((sum, r) => sum + r.duration_ms, 0);
  const coverageScore = scenarios.length > 0 ? Math.round((passed / scenarios.length) * 100) : 0;

  const report: TestReport = {
    run_id: runId,
    base_url: baseUrl,
    started_at: startedAt,
    finished_at: finishedAt,
    duration_ms: totalDuration,
    total_scenarios: scenarios.length,
    passed,
    failed,
    skipped,
    coverage_score: coverageScore,
    results,
    pages_tested: [...pagesTested],
    report_html_path: htmlReportPath,
    report_json_path: jsonReportPath,
  };

  // Persist report
  fs.writeFileSync(path.join(reportDir, `report-${runId}.json`), JSON.stringify(report, null, 2));
  return report;
}

// ─────────────────────────────── MCP Setup ────────────────────────────────

const reportDir = process.env.REPORT_DIR ?? path.join(process.cwd(), ".test-reports");
const defaultBaseUrl = process.env.TEST_BASE_URL ?? "http://localhost:3000";

const TOOLS: Tool[] = [
  {
    name: "run_tests",
    description: "Run a set of E2E test scenarios against a deployed application using Playwright.",
    inputSchema: {
      type: "object",
      properties: {
        base_url: { type: "string", description: "The app base URL to test against" },
        scenarios: {
          type: "array",
          description: "Test scenarios to execute",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              name: { type: "string" },
              page_url: { type: "string" },
              steps: { type: "array" },
              expected_outcome: { type: "string" },
            },
            required: ["id", "name", "steps"],
          },
        },
        timeout_ms: { type: "number", description: "Max timeout per test run (default: 120000)" },
      },
      required: ["scenarios"],
    },
  },
  {
    name: "take_screenshot",
    description: "Take a screenshot of a specific page.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        output_path: { type: "string" },
        full_page: { type: "boolean", default: true },
      },
      required: ["url"],
    },
  },
  {
    name: "get_report",
    description: "Get the most recent test report.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: { type: "string", description: "Specific run ID (omit for latest)" },
      },
    },
  },
  {
    name: "get_coverage",
    description: "Get test coverage summary from the most recent run.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_scenarios",
    description: "List all test scenarios from the latest run.",
    inputSchema: { type: "object", properties: {} },
  },
];

const server = new Server(
  { name: "e2e-testing", version: "4.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args = {} } = request.params;

  try {
    switch (name) {
      case "run_tests": {
        const report = runPlaywrightTests(
          args.scenarios as TestScenario[],
          (args.base_url as string) ?? defaultBaseUrl,
          reportDir,
          (args.timeout_ms as number) ?? 120000
        );
        return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
      }

      case "take_screenshot": {
        const screenshotScript = `
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(${JSON.stringify(args.url)}, { waitUntil: 'networkidle' });
  await page.screenshot({ path: ${JSON.stringify(args.output_path ?? path.join(reportDir, `screenshot-${Date.now()}.png`))}, fullPage: ${args.full_page ?? true} });
  await browser.close();
})();
`;
        const tmpScript = path.join(reportDir, `screenshot-${Date.now()}.js`);
        fs.mkdirSync(reportDir, { recursive: true });
        fs.writeFileSync(tmpScript, screenshotScript);
        const result = spawnSync("node", [tmpScript], { timeout: 30000, encoding: "utf-8" });
        fs.unlinkSync(tmpScript);
        if (result.status !== 0) {
          return { content: [{ type: "text", text: `Screenshot failed: ${result.stderr}` }], isError: true };
        }
        return { content: [{ type: "text", text: `Screenshot saved: ${args.output_path}` }] };
      }

      case "get_report": {
        const files = fs.existsSync(reportDir)
          ? fs.readdirSync(reportDir).filter(f => f.startsWith("report-") && f.endsWith(".json"))
          : [];
        if (files.length === 0) return { content: [{ type: "text", text: "No reports found." }] };
        const latest = files.sort().reverse()[0];
        const report = JSON.parse(fs.readFileSync(path.join(reportDir, latest), "utf-8"));
        return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
      }

      case "get_coverage": {
        const files = fs.existsSync(reportDir)
          ? fs.readdirSync(reportDir).filter(f => f.startsWith("report-") && f.endsWith(".json"))
          : [];
        if (files.length === 0) return { content: [{ type: "text", text: "No reports found." }] };
        const latest = files.sort().reverse()[0];
        const report = JSON.parse(fs.readFileSync(path.join(reportDir, latest), "utf-8")) as TestReport;
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              coverage_score: report.coverage_score,
              passed: report.passed,
              failed: report.failed,
              total: report.total_scenarios,
              pages_tested: report.pages_tested,
            }, null, 2)
          }]
        };
      }

      case "list_scenarios": {
        const files = fs.existsSync(reportDir)
          ? fs.readdirSync(reportDir).filter(f => f.startsWith("report-") && f.endsWith(".json"))
          : [];
        if (files.length === 0) return { content: [{ type: "text", text: "No reports found." }] };
        const latest = files.sort().reverse()[0];
        const report = JSON.parse(fs.readFileSync(path.join(reportDir, latest), "utf-8")) as TestReport;
        return { content: [{ type: "text", text: JSON.stringify(report.results.map(r => ({ id: r.scenario_id, name: r.scenario_name, status: r.status })), null, 2) }] };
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