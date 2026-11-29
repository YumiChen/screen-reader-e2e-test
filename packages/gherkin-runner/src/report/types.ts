import type { DriverEnvironment } from "../driver.js";
import type { Assertion, StepStatus } from "../steps.js";

export type ScenarioStatus = "passed" | "failed" | "error" | "skipped";

export interface StepReport {
  keyword: string;
  text: string;
  status: StepStatus;
  durationMs: number;
  /** Actual VoiceOver output captured by this step (action steps). */
  announcement?: string | null;
  announcementChanged?: boolean;
  method?: string;
  assertion?: Assertion;
  message?: string;
  limitations?: string[];
}

export interface ScenarioReport {
  feature: string;
  name: string;
  uri: string;
  tags: string[];
  /** Mandatory scenarios fail the suite; @optional/@advisory ones don't. */
  mandatory: boolean;
  status: ScenarioStatus;
  startedAt: string;
  durationMs: number;
  /** All expected strings from this scenario's assertions. */
  expected: string[];
  /** The announcement the last assertion was evaluated against. */
  actual: string | null;
  steps: StepReport[];
  error?: string;
}

export interface SuiteReport {
  schemaVersion: 1;
  testSuite: string;
  status: "passed" | "failed" | "error";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  environment: DriverEnvironment | (Partial<DriverEnvironment> & { os: string; screenReader: "VoiceOver"; browser: "Safari" });
  summary: { total: number; passed: number; failed: number; errors: number; skipped: number; optionalFailures: number };
  scenarios: ScenarioReport[];
  /** Set when the suite couldn't run (e.g. worker not ready). */
  error?: string;
  notes: string[];
}
