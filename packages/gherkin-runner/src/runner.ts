import type { RunnerConfig } from "./config.js";
import type { DriverEnvironment, VoiceOverDriver } from "./driver.js";
import type { ParsedScenario } from "./parser.js";
import type { ScenarioReport, StepReport, SuiteReport } from "./report/types.js";
import { findStep, type StepWorld } from "./steps.js";

const OPTIONAL_TAGS = new Set(["@optional", "@advisory", "@known-issue"]);
const SKIP_TAGS = new Set(["@skip", "@wip"]);

export interface RunOptions {
  suiteName: string;
  config: RunnerConfig;
  driver: VoiceOverDriver;
  onScenario?: (s: ScenarioReport) => void;
  /** Only run scenarios with one of these tags. */
  tags?: string[];
}

const NOTES = [
  "Announcements are VoiceOver's own output (AppleScript `last phrase`); nothing is derived from the DOM.",
  "Pass/fail is decided by deterministic string assertions, not by an LLM.",
  "A step whose announcement could not be captured is reported as an error and never as passed.",
];

export async function runSuite(scenarios: ParsedScenario[], opts: RunOptions): Promise<SuiteReport> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const { driver, config } = opts;
  const results: ScenarioReport[] = [];
  let env: DriverEnvironment | null = null;
  let suiteError: string | undefined;

  const selected = opts.tags?.length ? scenarios.filter((s) => s.tags.some((t) => opts.tags!.includes(t))) : scenarios;

  try {
    const health = await driver.healthCheck();
    if (!health.ready) throw new Error(`VoiceOver worker is not ready:\n- ${health.failures.join("\n- ")}`);
    await driver.openSession(opts.suiteName);
    try {
      for (const sc of selected) {
        const r = await runScenario(sc, driver, config);
        results.push(r);
        opts.onScenario?.(r);
      }
      env = await driver.environment().catch(() => null);
    } finally {
      await driver.closeSession().catch(() => undefined);
    }
  } catch (e) {
    suiteError = e instanceof Error ? e.message : String(e);
    // Anything that didn't run is an error, never a pass.
    for (const sc of selected.slice(results.length)) {
      results.push(blankScenario(sc, "error", `Not executed: ${suiteError}`));
    }
  }

  const summary = {
    total: results.length,
    passed: results.filter((r) => r.status === "passed").length,
    failed: results.filter((r) => r.status === "failed").length,
    errors: results.filter((r) => r.status === "error").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    optionalFailures: results.filter((r) => !r.mandatory && (r.status === "failed" || r.status === "error")).length,
  };
  const mandatoryBad = results.some((r) => r.mandatory && (r.status === "failed" || r.status === "error"));
  const finished = Date.now();
  return {
    schemaVersion: 1,
    testSuite: opts.suiteName,
    status: suiteError ? "error" : mandatoryBad ? "failed" : "passed",
    startedAt,
    finishedAt: new Date(finished).toISOString(),
    durationMs: finished - started,
    environment: env ?? { os: "macOS", screenReader: "VoiceOver", browser: "Safari", driver: driver.kind },
    summary,
    scenarios: results,
    ...(suiteError ? { error: suiteError } : {}),
    notes: NOTES,
  };
}

function blankScenario(sc: ParsedScenario, status: ScenarioReport["status"], error?: string): ScenarioReport {
  return {
    feature: sc.feature,
    name: sc.name,
    uri: sc.uri,
    tags: sc.tags,
    mandatory: !sc.tags.some((t) => OPTIONAL_TAGS.has(t)),
    status,
    startedAt: new Date().toISOString(),
    durationMs: 0,
    expected: [],
    actual: null,
    steps: sc.steps.map((s) => ({ keyword: s.keyword, text: s.text, status: "skipped", durationMs: 0 })),
    ...(error ? { error } : {}),
  };
}

export async function runScenario(sc: ParsedScenario, driver: VoiceOverDriver, config: RunnerConfig): Promise<ScenarioReport> {
  if (sc.tags.some((t) => SKIP_TAGS.has(t))) return blankScenario(sc, "skipped");
  const report = blankScenario(sc, "passed");
  const t0 = Date.now();
  const world: StepWorld = { driver, config, last: null };
  let halted = false;

  report.steps = [];
  for (const step of sc.steps) {
    const sr: StepReport = { keyword: step.keyword, text: step.text, status: "skipped", durationMs: 0 };
    report.steps.push(sr);
    if (halted) continue;
    const s0 = Date.now();
    const found = findStep(step.text);
    if (!found) {
      sr.status = "undefined";
      sr.message = "No step definition matches this text. See `vo-gherkin steps` for supported steps.";
      halted = true;
    } else {
      try {
        const out = await found.def.run(world, found.match);
        sr.status = out.status;
        if (out.announcement) {
          sr.announcement = out.announcement.text;
          sr.announcementChanged = out.announcement.changed;
          if (out.announcement.method) sr.method = out.announcement.method;
          if (out.announcement.limitations?.length) sr.limitations = out.announcement.limitations;
        }
        if (out.assertion) {
          sr.assertion = out.assertion;
          report.expected.push(out.assertion.expected);
          report.actual = out.assertion.actual;
        }
        if (out.message) sr.message = out.message;
        // Keep evaluating assertions after a failed assertion (more evidence),
        // but stop after a failed action or error.
        if (out.status === "error" || (out.status === "failed" && !out.assertion)) halted = true;
      } catch (e) {
        sr.status = "error";
        sr.message = e instanceof Error ? e.message : String(e);
        halted = true;
      }
    }
    sr.durationMs = Date.now() - s0;
  }

  const statuses = report.steps.map((s) => s.status);
  report.status = statuses.some((s) => s === "error" || s === "undefined") ? "error" : statuses.some((s) => s === "failed") ? "failed" : "passed";
  if (report.status === "passed" && report.expected.length === 0) {
    // A scenario with no assertions proves nothing.
    report.status = "error";
    report.error = "Scenario has no assertions (Then steps); nothing was verified.";
  }
  const firstBad = report.steps.find((s) => s.status !== "passed" && s.status !== "skipped");
  if (firstBad?.message && !report.error) report.error = firstBad.message;
  report.durationMs = Date.now() - t0;
  return report;
}
