/**
 * MOCKED macOS. Simulates osascript/pgrep at the process boundary so the real
 * VoiceOverController/SafariController code paths run. The announcements are
 * fixtures a test supplies; they are NOT VoiceOver output and must never be
 * used as evidence of real screen-reader behaviour.
 */
import {
  AppleScriptSource,
  AutomationError,
  ErrorCode,
  SafariController,
  VoiceOverController,
  type AppleScriptRunner,
  type BinaryName,
  type ExecResult,
  type RunOptions,
  type SafeExec,
} from "@voiceover-testing/macos-automation";
import { backendFrom, type VoiceOverBackend } from "../src/services/backend.js";

export interface FakeMacState {
  voRunning: boolean;
  appleScriptEnabled: boolean;
  safariRunning: boolean;
  url: string;
  title: string;
  /** Items the VO cursor walks over, as VoiceOver would announce them (fixture). */
  items: string[];
  cursor: number;
  lastPhrase: string;
  scripts: string[];
}

export function createFakeMac(items: string[] = ["Sign in – Demo, HTML content", "Sign in, heading level 1", "Email address, edit text", "Password, secure edit text", "Sign in, button"]) {
  const state: FakeMacState = { voRunning: false, appleScriptEnabled: true, safariRunning: false, url: "", title: "", items, cursor: 0, lastPhrase: "", scripts: [] };
  const ok = (stdout: string): ExecResult => ({ stdout, stderr: "", exitCode: 0 });
  const speak = () => (state.lastPhrase = state.items[state.cursor] ?? "");

  const exec: SafeExec = {
    async run(binary: BinaryName, args: readonly string[] = []): Promise<ExecResult> {
      switch (binary) {
        case "pgrep":
          return args[1] === "VoiceOver" && state.voRunning ? ok("42\n") : { stdout: "", stderr: "", exitCode: 1 };
        case "voiceOverStarter":
          state.voRunning = true;
          state.lastPhrase = "VoiceOver on Safari";
          return ok("");
        case "sw_vers":
          return ok(args[0] === "-buildVersion" ? "24G517" : "15.7.4");
        case "uname":
          return ok("arm64");
        case "sysctl":
          return ok("0");
        case "launchctl":
          return ok("Aqua");
        case "stat":
          return ok(process.env.USER ?? "runner");
        case "csrutil":
          return ok("System Integrity Protection status: enabled.");
        case "defaults":
          return args[2] === "SCREnableAppleScript" ? ok(state.appleScriptEnabled ? "1" : "0") : ok("10");
        case "xcodeSelect":
          return ok("/Library/Developer/CommandLineTools");
        default:
          return { stdout: "", stderr: "unsupported in fake", exitCode: 1 };
      }
    },
  };

  const runner: AppleScriptRunner = {
    async run(script: AppleScriptSource, _opts: RunOptions = {}): Promise<string> {
      if (!(script instanceof AppleScriptSource)) throw new Error("raw script");
      const s = script.text;
      state.scripts.push(s);
      if (s.includes('tell application "VoiceOver"') && !state.appleScriptEnabled) {
        throw new AutomationError(ErrorCode.VOICEOVER_APPLESCRIPT_DISABLED, "disabled", { remediation: "enable it" });
      }
      if (s === 'return application "Safari" is running') return String(state.safariRunning);
      if (s.includes("return u & (character id 9) & t")) {
        if (!state.safariRunning) return "__VO_SAFARI_NOT_RUNNING__";
        return `${state.url}\t${state.title}`;
      }
      const setUrl = /set URL of front document to "([^"]*)"/.exec(s);
      if (setUrl) {
        state.safariRunning = true;
        state.url = setUrl[1]!;
        state.title = "Sign in – Demo";
        state.cursor = 0;
        if (state.voRunning) speak();
        return "";
      }
      if (s.includes('tell application "Safari" to activate')) return "";
      if (s.includes("version of application")) return "18.6";
      if (s.includes("System Events") && s.includes("every window")) return "";
      if (s.includes("count of documents")) return "1";
      if (s.includes("content of last phrase")) return state.lastPhrase;
      if (s.includes("text under cursor")) return state.items[state.cursor] ?? "";
      if (s.includes("move right")) { state.cursor = Math.min(state.cursor + 1, state.items.length - 1); speak(); return ""; }
      if (s.includes("move left")) { state.cursor = Math.max(state.cursor - 1, 0); speak(); return ""; }
      if (s.includes("move to first item")) { state.cursor = 0; speak(); return ""; }
      if (s.includes("move to last item")) { state.cursor = state.items.length - 1; speak(); return ""; }
      if (s.includes("move into item") || s.includes("move out of item") || s.includes("perform action")) { speak(); return ""; }
      if (s.includes("key code 4 using")) {
        const next = state.items.findIndex((t, i) => i > state.cursor && /heading/.test(t));
        if (next >= 0) state.cursor = next;
        speak();
        return "";
      }
      if (s.includes("perform command")) {
        const cmd = /perform command "([^"]+)"/.exec(s)?.[1] ?? "";
        const matchRe = cmd.includes("heading")
          ? /heading/i
          : cmd.includes("text field")
            ? /edit text|field/i
            : cmd.includes("button")
              ? /button/i
              : cmd.includes("link")
                ? /link/i
                : cmd.includes("landmark")
                  ? /landmark|navigation|main/i
                  : null;
        if (matchRe) {
          const next = state.items.findIndex((t, i) => i > state.cursor && matchRe.test(t));
          if (next >= 0) state.cursor = next;
        }
        speak();
        return "";
      }
      if (s.includes("enabled of caption window")) return "false, false, 1.0";
      if (s.trim().endsWith("quit\nend transaction\nend tell")) { state.voRunning = false; return ""; }
      throw new Error(`fake mac: unhandled script\n${s}`);
    },
  };

  const instant = { now: () => Date.now(), sleep: async () => undefined };
  // A fake clock that advances on sleep keeps settle loops fast and deterministic.
  let t = Date.now();
  const clock = { now: () => t, sleep: async (ms: number) => { t += ms; } };
  void instant;
  const voiceOver = new VoiceOverController({ runner, exec, clock });
  const safari = new SafariController({ runner, clock });
  const backend: VoiceOverBackend = backendFrom({ voiceOver, safari, exec, runner, fileExists: async (p) => !p.includes(".VoiceOverAppleScriptEnabled") || state.appleScriptEnabled });
  return { state, backend };
}
