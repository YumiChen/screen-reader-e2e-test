/**
 * Test doubles. MOCKED: nothing here talks to macOS.
 */
import { AppleScriptSource, type AppleScriptRunner, type RunOptions } from "../src/applescript.js";
import type { BinaryName, ExecOptions, ExecResult, SafeExec } from "../src/exec.js";
import type { Clock } from "../src/mutex.js";

export class FakeClock implements Clock {
  t = 1_700_000_000_000;
  now() {
    return this.t;
  }
  async sleep(ms: number) {
    this.t += ms;
  }
}

type ExecHandler = (args: readonly string[], opts: ExecOptions) => ExecResult | Promise<ExecResult>;

export class FakeExec implements SafeExec {
  calls: { binary: BinaryName; args: readonly string[] }[] = [];
  handlers: Partial<Record<BinaryName, ExecHandler>> = {};
  voiceOverRunning = true;

  constructor() {
    this.handlers.pgrep = (args) =>
      args[1] === "VoiceOver" && this.voiceOverRunning ? ok("123\n") : { stdout: "", stderr: "", exitCode: 1 };
    this.handlers.voiceOverStarter = () => {
      this.voiceOverRunning = true;
      return ok("");
    };
  }

  async run(binary: BinaryName, args: readonly string[] = [], opts: ExecOptions = {}): Promise<ExecResult> {
    this.calls.push({ binary, args });
    const h = this.handlers[binary];
    if (!h) return { stdout: "", stderr: `no fake for ${binary}`, exitCode: 1 };
    return h(args, opts);
  }
}

export const ok = (stdout: string): ExecResult => ({ stdout, stderr: "", exitCode: 0 });

type Rule = { match: RegExp; respond: (script: string, opts: RunOptions) => string | Promise<string> };

/** Records every script and answers with the first matching rule. */
export class ScriptedRunner implements AppleScriptRunner {
  scripts: string[] = [];
  private rules: Rule[] = [];

  on(match: RegExp, respond: Rule["respond"] | string): this {
    this.rules.push({ match, respond: typeof respond === "string" ? () => respond : respond });
    return this;
  }

  async run(script: AppleScriptSource, opts: RunOptions = {}): Promise<string> {
    if (!(script instanceof AppleScriptSource)) throw new Error("raw script passed");
    this.scripts.push(script.text);
    for (const r of this.rules) if (r.match.test(script.text)) return r.respond(script.text, opts);
    throw new Error(`Unexpected script:\n${script.text}`);
  }
}

/**
 * Simulates VoiceOver's `last phrase` changing after cursor actions. It holds
 * scripted phrases a test supplies; it does not generate announcements.
 */
export function voiceOverSim(runner: ScriptedRunner, phrases: string[], initial = "Safari") {
  let current = initial;
  let i = 0;
  runner.on(/content of last phrase/, () => current);
  runner.on(/tell vo cursor to (move|perform)|perform command|key code/, () => {
    if (i < phrases.length) current = phrases[i++]!;
    return "";
  });
  return {
    get current() {
      return current;
    },
  };
}
