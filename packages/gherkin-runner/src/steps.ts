import { resolvePage, type RunnerConfig } from "./config.js";
import type { FindType, StepAnnouncement, VoiceOverDriver } from "./driver.js";

export type StepStatus = "passed" | "failed" | "error" | "skipped" | "undefined";

export interface Assertion {
  kind: "contains" | "not-contains" | "equals" | "matches";
  expected: string;
  actual: string | null;
  passed: boolean;
}

export interface StepOutcome {
  status: StepStatus;
  announcement?: StepAnnouncement;
  assertion?: Assertion;
  message?: string;
}

export interface StepWorld {
  driver: VoiceOverDriver;
  config: RunnerConfig;
  /** The most recent VoiceOver announcement captured by an action step. */
  last: StepAnnouncement | null;
}

interface StepDef {
  pattern: RegExp;
  run: (world: StepWorld, m: RegExpExecArray) => Promise<StepOutcome>;
}

const Q = `"((?:[^"\\\\]|\\\\.)*)"`; // quoted string with escapes
const unq = (s: string) => s.replace(/\\(.)/g, "$1");
const norm = (s: string) => s.replace(/\s+/g, " ").trim();

const TYPE_WORDS: Record<string, FindType> = {
  heading: "heading",
  link: "link",
  "form control": "formControl",
  control: "formControl",
  list: "list",
  table: "table",
  graphic: "graphic",
  image: "graphic",
  button: "button",
  "text field": "textField",
  field: "textField",
  landmark: "landmark",
  region: "landmark",
};
const TYPE_ALT = Object.keys(TYPE_WORDS).sort((a, b) => b.length - a.length).join("|");

/** Run an action, record its announcement, and fail if it couldn't be captured. */
async function act(world: StepWorld, fn: () => Promise<StepAnnouncement>): Promise<StepOutcome> {
  const a = await fn();
  world.last = a;
  if (a.error) return { status: "error", announcement: a, message: `${a.error.code}: ${a.error.message}` };
  return { status: "passed", announcement: a };
}

function assertAnnouncement(world: StepWorld, kind: Assertion["kind"], expected: string): StepOutcome {
  const actual = world.last?.text ?? null;
  if (actual === null) {
    return {
      status: "error",
      assertion: { kind, expected, actual: null, passed: false },
      message: "No VoiceOver announcement was captured, so this assertion can't pass.",
    };
  }
  const cs = world.config.caseSensitive;
  const a = cs ? norm(actual) : norm(actual).toLowerCase();
  const e = cs ? norm(expected) : norm(expected).toLowerCase();
  let passed: boolean;
  switch (kind) {
    case "contains":
      passed = a.includes(e);
      break;
    case "not-contains":
      passed = !a.includes(e);
      break;
    case "equals":
      passed = a === e;
      break;
    case "matches": {
      let re: RegExp;
      try {
        re = new RegExp(expected, cs ? "" : "i");
      } catch {
        return { status: "error", message: `Invalid regular expression: ${expected}` };
      }
      passed = re.test(actual);
      break;
    }
  }
  return {
    status: passed ? "passed" : "failed",
    assertion: { kind, expected, actual, passed },
    ...(passed ? {} : { message: `Expected announcement to ${kind.replace("-", " ")} "${expected}" but VoiceOver said "${actual}"` }),
  };
}

export const STEP_DEFINITIONS: StepDef[] = [
  // ---------------------------------------------------------- setup
  { pattern: /^VoiceOver is (?:running|on|started)$/i, run: (w) => act(w, () => w.driver.startVoiceOver()) },
  {
    pattern: new RegExp(`^I am on the (?:${Q}|(.+?)) page$`, "i"),
    run: (w, m) => act(w, () => w.driver.openUrl(resolvePage(unq(m[1] ?? m[2] ?? ""), w.config), { moveToWebContent: w.config.moveToWebContent })),
  },
  {
    pattern: new RegExp(`^I (?:open|visit|navigate to the URL) ${Q}$`, "i"),
    run: (w, m) => act(w, () => w.driver.openUrl(resolvePage(unq(m[1]!), w.config), { moveToWebContent: w.config.moveToWebContent })),
  },
  { pattern: /^I (?:move|go) (?:in)?to the web content$/i, run: (w) => act(w, () => w.driver.moveToWebContent()) },

  // ---------------------------------------------------------- navigation
  {
    pattern: new RegExp(`^I navigate to the (?:${Q}|(.+?)) (${TYPE_ALT})$`, "i"),
    run: async (w, m) => {
      const text = unq(m[1] ?? m[2] ?? "");
      const type = TYPE_WORDS[m[3]!.toLowerCase()];
      const r = await w.driver.findByText(text, { maxSteps: w.config.maxSteps, ...(type ? { type } : {}) });
      w.last = r;
      if (r.error) return { status: "error", announcement: r, message: `${r.error.code}: ${r.error.message}` };
      if (!r.found) return { status: "failed", announcement: r, message: `VoiceOver did not announce "${text}" within ${r.steps} moves. Visited: ${r.visited.slice(-5).join(" | ")}` };
      return { status: "passed", announcement: r };
    },
  },
  {
    pattern: new RegExp(`^I navigate to ${Q}$`, "i"),
    run: async (w, m) => {
      const text = unq(m[1]!);
      const r = await w.driver.findByText(text, { maxSteps: w.config.maxSteps });
      w.last = r;
      if (r.error) return { status: "error", announcement: r, message: `${r.error.code}: ${r.error.message}` };
      return r.found ? { status: "passed", announcement: r } : { status: "failed", announcement: r, message: `VoiceOver did not announce "${text}" within ${r.steps} moves` };
    },
  },
  { pattern: /^I move to the (next|previous|first|last) item$/i, run: (w, m) => act(w, () => w.driver.move(m[1]!.toLowerCase() as "next")) },
  {
    pattern: new RegExp(`^I move to the (next|previous) (${TYPE_ALT})$`, "i"),
    run: async (w, m) => {
      const r = await w.driver.find(TYPE_WORDS[m[2]!.toLowerCase()]!, m[1]!.toLowerCase() as "next");
      w.last = r;
      if (r.error) return { status: "error", announcement: r, message: `${r.error.code}: ${r.error.message}` };
      return r.found ? { status: "passed", announcement: r } : { status: "failed", announcement: r, message: `No ${m[1]} ${m[2]} found` };
    },
  },
  { pattern: /^I (?:activate|press|click) the current item$/i, run: (w) => act(w, () => w.driver.activate()) },
  { pattern: /^I interact with the current item$/i, run: (w) => act(w, () => w.driver.interact()) },
  { pattern: /^I stop interacting$/i, run: (w) => act(w, () => w.driver.stopInteracting()) },
  { pattern: /^I read the current announcement$/i, run: (w) => act(w, () => w.driver.currentAnnouncement()) },
  {
    pattern: /^I wait (\d{1,5}) ?(ms|milliseconds|seconds?)$/i,
    run: async (w, m) => {
      const n = Number(m[1]);
      const ms = /^s/i.test(m[2]!) ? n * 1000 : n;
      await new Promise((r) => setTimeout(r, Math.min(ms, 30_000)));
      return act(w, () => w.driver.currentAnnouncement());
    },
  },

  // ---------------------------------------------------------- assertions
  { pattern: new RegExp(`^(?:the announcement|VoiceOver) should (?:contain|announce|say) ${Q}$`, "i"), run: async (w, m) => assertAnnouncement(w, "contains", unq(m[1]!)) },
  { pattern: new RegExp(`^(?:the announcement|VoiceOver) should not (?:contain|announce|say) ${Q}$`, "i"), run: async (w, m) => assertAnnouncement(w, "not-contains", unq(m[1]!)) },
  { pattern: new RegExp(`^the announcement should (?:be|equal) ${Q}$`, "i"), run: async (w, m) => assertAnnouncement(w, "equals", unq(m[1]!)) },
  { pattern: /^the announcement should match \/(.+)\/$/i, run: async (w, m) => assertAnnouncement(w, "matches", m[1]!) },
];

export function findStep(text: string): { def: StepDef; match: RegExpExecArray } | null {
  for (const def of STEP_DEFINITIONS) {
    def.pattern.lastIndex = 0;
    const m = def.pattern.exec(text.trim());
    if (m) return { def, match: m };
  }
  return null;
}

/** Human-readable list for docs / `vo-gherkin steps`. */
export const STEP_CATALOG = [
  "Given VoiceOver is running",
  'Given I am on the "sign-in" page   (alias from config.pages, or a path starting with /)',
  'Given I open "https://example.com/path"',
  "When I move to the web content",
  'When I navigate to the "Email address" field   (steps item by item until VoiceOver says the text)',
  'When I navigate to "Some text"',
  "When I move to the next|previous|first|last item",
  "When I move to the next|previous heading|link|form control|landmark|button|list|table|graphic|text field",
  "When I activate the current item",
  "When I interact with the current item / When I stop interacting",
  "When I wait 500 ms   (then re-reads VoiceOver's last phrase)",
  "When I read the current announcement",
  'Then the announcement should contain "text"   (case-insensitive by default)',
  'Then the announcement should not contain "text"',
  'Then the announcement should be "exact text"',
  "Then the announcement should match /regex/",
];
