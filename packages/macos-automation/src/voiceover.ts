import { applescript, keyword, num, str, type AppleScriptRunner, type AppleScriptSource } from "./applescript.js";
import { AutomationError, ErrorCode, Remediation, isAutomationError } from "./errors.js";
import type { SafeExec } from "./exec.js";
import { Mutex, realClock, type Clock } from "./mutex.js";

export const DIRECTIONS = ["up", "down", "left", "right"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const PLACES = ["first item", "last item"] as const;
export type Place = (typeof PLACES)[number];

/** How a navigation primitive is executed. Reported back so results are auditable. */
export type ExecutionMethod = "applescript" | "commander" | "keystroke";

/**
 * Element-type navigation. VoiceOver's AppleScript dictionary has no
 * "next heading" command, so headings, links, form controls, lists, tables and
 * graphics use the standard VO keyboard commands sent via System Events
 * (requires Accessibility permission). Buttons, text fields and landmarks use
 * named commander commands.
 */
export const FIND_TARGETS = ["heading", "link", "formControl", "list", "table", "graphic", "button", "textField", "landmark"] as const;
export type FindTarget = (typeof FIND_TARGETS)[number];

/** macOS ANSI virtual key codes. */
const KEY = { h: 4, g: 5, x: 7, t: 17, l: 37, j: 38 } as const;

type KeystrokeSpec = { method: "keystroke"; keyCode: number; representation: string };
type CommanderSpec = { method: "commander"; next: string; previous: string };

const FIND_SPECS: Record<FindTarget, KeystrokeSpec | CommanderSpec> = {
  heading: { method: "keystroke", keyCode: KEY.h, representation: "VO-Command-H" },
  link: { method: "keystroke", keyCode: KEY.l, representation: "VO-Command-L" },
  formControl: { method: "keystroke", keyCode: KEY.j, representation: "VO-Command-J" },
  list: { method: "keystroke", keyCode: KEY.x, representation: "VO-Command-X" },
  table: { method: "keystroke", keyCode: KEY.t, representation: "VO-Command-T" },
  graphic: { method: "keystroke", keyCode: KEY.g, representation: "VO-Command-G" },
  button: { method: "commander", next: "find next button", previous: "find previous button" },
  textField: { method: "commander", next: "find next field", previous: "find previous field" },
  landmark: { method: "commander", next: "find next landmark", previous: "find previous landmark" },
};

/** Commander commands this package may send. Nothing outside this list is accepted. */
export const ALLOWED_COMMANDER_COMMANDS = [
  "find next button",
  "find previous button",
  "find next field",
  "find previous field",
  "find next landmark",
  "find previous landmark",
  "read contents of voiceover cursor",
  "describe item in voiceover cursor",
  "start interacting with item",
  "stop interacting with item",
] as const;
export type CommanderCommand = (typeof ALLOWED_COMMANDER_COMMANDS)[number];

const WEB_AREA_MARKER = /\b(html content|web content|web area)\b/i;

export interface Announcement {
  /** Exactly what VoiceOver reported as its last phrase. `null` = could not be read. */
  text: string | null;
  /** False when the phrase is identical to before the action (may mean nothing new was spoken). */
  changed: boolean;
  source: "voiceover-last-phrase";
  capturedAt: string;
  waitedMs: number;
  /** Set when text is null. */
  error?: { code: string; message: string };
}

export interface ActionResult {
  action: string;
  method: ExecutionMethod;
  announcement: Announcement;
}

export interface CaptureOptions {
  /** Max time to wait for the phrase to change after an action. */
  settleTimeoutMs?: number;
  /** Phrase must stay unchanged this long to count as complete. */
  stableMs?: number;
  pollMs?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface VoiceOverSettings {
  captionWindowEnabled: boolean | null;
  brailleWindowEnabled: boolean | null;
  cursorMagnification: number | null;
  appleScriptControlPreference: boolean | null;
  voiceOverVersion: string | null;
  /** Settings VoiceOver does not expose through AppleScript. */
  notExposed: string[];
}

export interface SettableVoiceOverSettings {
  captionWindowEnabled?: boolean;
  brailleWindowEnabled?: boolean;
  cursorMagnification?: number;
}

export interface VoiceOverControllerOptions {
  runner: AppleScriptRunner;
  exec: SafeExec;
  clock?: Clock;
  commandTimeoutMs?: number;
  startTimeoutMs?: number;
}

const VO = "VoiceOver";

export class VoiceOverController {
  private readonly runner: AppleScriptRunner;
  private readonly exec: SafeExec;
  private readonly clock: Clock;
  private readonly commandTimeoutMs: number;
  private readonly startTimeoutMs: number;
  private readonly mutex = new Mutex();

  constructor(opts: VoiceOverControllerOptions) {
    this.runner = opts.runner;
    this.exec = opts.exec;
    this.clock = opts.clock ?? realClock;
    this.commandTimeoutMs = opts.commandTimeoutMs ?? 15_000;
    this.startTimeoutMs = opts.startTimeoutMs ?? 30_000;
  }

  // ---------------------------------------------------------------- lifecycle

  /** Process check only. Never sends an Apple event, so it can't launch VoiceOver by accident. */
  async isRunning(signal?: AbortSignal): Promise<boolean> {
    const r = await this.exec.run("pgrep", ["-x", VO], { timeoutMs: 5_000, ...(signal ? { signal } : {}) });
    return r.exitCode === 0 && r.stdout.trim().length > 0;
  }

  async start(opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<{ alreadyRunning: boolean; waitedMs: number }> {
    return this.mutex.runExclusive(async () => {
      const t0 = this.clock.now();
      if (await this.isRunning(opts.signal)) {
        await this.probeAppleScript(opts.signal);
        return { alreadyRunning: true, waitedMs: 0 };
      }
      const r = await this.exec.run("voiceOverStarter", [], { timeoutMs: 10_000, ...(opts.signal ? { signal: opts.signal } : {}) });
      if (r.exitCode !== 0) {
        throw new AutomationError(ErrorCode.VOICEOVER_START_FAILED, "VoiceOverStarter exited with an error", { stderr: r.stderr });
      }
      const deadline = t0 + (opts.timeoutMs ?? this.startTimeoutMs);
      let lastError: unknown;
      while (this.clock.now() < deadline) {
        if (await this.isRunning(opts.signal)) {
          try {
            await this.probeAppleScript(opts.signal);
            return { alreadyRunning: false, waitedMs: this.clock.now() - t0 };
          } catch (e) {
            // These won't fix themselves by waiting.
            if (isAutomationError(e) && (e.code === ErrorCode.VOICEOVER_APPLESCRIPT_DISABLED || e.code === ErrorCode.AUTOMATION_PERMISSION_DENIED)) throw e;
            lastError = e;
          }
        }
        await this.clock.sleep(500, opts.signal);
      }
      throw new AutomationError(ErrorCode.VOICEOVER_START_FAILED, "VoiceOver did not become ready in time", {}, { cause: lastError });
    });
  }

  async stop(opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<{ wasRunning: boolean }> {
    return this.mutex.runExclusive(async () => {
      if (!(await this.isRunning(opts.signal))) return { wasRunning: false };
      await this.vo(applescript`quit`, opts);
      const deadline = this.clock.now() + (opts.timeoutMs ?? 10_000);
      while (this.clock.now() < deadline) {
        if (!(await this.isRunning(opts.signal))) return { wasRunning: true };
        await this.clock.sleep(250, opts.signal);
      }
      throw new AutomationError(ErrorCode.TIMEOUT, "VoiceOver did not exit after quit");
    });
  }

  // ---------------------------------------------------------------- reading

  /** Raw `content of last phrase`. */
  async lastPhrase(opts: { signal?: AbortSignal } = {}): Promise<string> {
    return this.mutex.runExclusive(() => this.readLastPhrase(opts.signal));
  }

  /** Raw `text under cursor of vo cursor`. */
  async textUnderCursor(opts: { signal?: AbortSignal } = {}): Promise<string> {
    return this.mutex.runExclusive(async () => {
      await this.requireRunning(opts.signal);
      return this.vo(applescript`return text under cursor of vo cursor`, opts);
    });
  }

  /** Capture the current phrase without performing an action. */
  async currentAnnouncement(opts: { signal?: AbortSignal } = {}): Promise<Announcement> {
    return this.mutex.runExclusive(async () => {
      const t0 = this.clock.now();
      try {
        const text = await this.readLastPhrase(opts.signal);
        return { text, changed: false, source: "voiceover-last-phrase", capturedAt: new Date(this.clock.now()).toISOString(), waitedMs: this.clock.now() - t0 };
      } catch (e) {
        return this.failedAnnouncement(e, t0);
      }
    });
  }

  // ---------------------------------------------------------------- navigation

  move(direction: Direction, opts: CaptureOptions = {}): Promise<ActionResult> {
    const d = keyword(direction, DIRECTIONS);
    return this.action(`move_${direction}`, "applescript", applescript`tell vo cursor to move ${d}`, opts);
  }

  moveTo(place: Place, opts: CaptureOptions = {}): Promise<ActionResult> {
    const p = keyword(place, PLACES);
    return this.action(`move_to_${place.replace(" ", "_")}`, "applescript", applescript`tell vo cursor to move to ${p}`, opts);
  }

  /** VO-Shift-Down equivalent. */
  interact(opts: CaptureOptions = {}): Promise<ActionResult> {
    return this.action("interact", "applescript", applescript`tell vo cursor to move into item`, opts);
  }

  /** VO-Shift-Up equivalent. */
  stopInteracting(opts: CaptureOptions = {}): Promise<ActionResult> {
    return this.action("stop_interacting", "applescript", applescript`tell vo cursor to move out of item`, opts);
  }

  /** VO-Space equivalent. */
  activate(opts: CaptureOptions = {}): Promise<ActionResult> {
    return this.action("activate", "applescript", applescript`tell vo cursor to perform action`, opts);
  }

  commander(command: CommanderCommand, opts: CaptureOptions = {}): Promise<ActionResult> {
    const c = str(command);
    if (!(ALLOWED_COMMANDER_COMMANDS as readonly string[]).includes(command)) {
      throw new AutomationError(ErrorCode.INVALID_INPUT, `Commander command not allowed: ${command}`);
    }
    return this.action(`commander:${command}`, "commander", applescript`tell commander to perform command ${c}`, opts);
  }

  /** Jump to the next/previous element of a given type. */
  find(target: FindTarget, direction: "next" | "previous", opts: CaptureOptions = {}): Promise<ActionResult> {
    const spec = FIND_SPECS[target];
    if (!spec) throw new AutomationError(ErrorCode.INVALID_INPUT, `Unknown find target: ${String(target)}`);
    const action = `find_${direction}_${target}`;
    if (spec.method === "commander") {
      const c = str(direction === "next" ? spec.next : spec.previous);
      return this.action(action, "commander", applescript`tell commander to perform command ${c}`, opts);
    }
    const mods = direction === "next" ? applescript`{control down, option down, command down}` : applescript`{control down, option down, command down, shift down}`;
    const script = applescript`tell application "System Events" to key code ${num(spec.keyCode)} using ${mods}`;
    return this.action(action, "keystroke", script, opts, /* targetApp */ "System Events");
  }

  /**
   * Step through items with the VO cursor until VoiceOver's own announcement
   * contains `text` (case-insensitive). Matching uses only what VoiceOver
   * spoke, never the DOM.
   */
  async findByText(
    text: string,
    opts: CaptureOptions & { direction?: "next" | "previous"; maxSteps?: number; target?: FindTarget } = {},
  ): Promise<{ found: boolean; steps: number; result: ActionResult | null; visited: string[] }> {
    if (!text.trim()) throw new AutomationError(ErrorCode.INVALID_INPUT, "Search text must not be empty");
    const max = Math.min(Math.max(opts.maxSteps ?? 50, 1), 500);
    const needle = text.toLowerCase();
    const visited: string[] = [];
    let last: ActionResult | null = null;
    let unchangedStreak = 0;
    for (let i = 1; i <= max; i++) {
      last = opts.target
        ? await this.find(opts.target, opts.direction ?? "next", opts)
        : await this.move(opts.direction === "previous" ? "left" : "right", opts);
      const spoken = last.announcement.text;
      if (spoken === null) {
        throw new AutomationError(ErrorCode.ANNOUNCEMENT_NOT_CAPTURED, "Could not read VoiceOver's announcement while searching", {
          step: i,
          cause: last.announcement.error,
        });
      }
      visited.push(spoken);
      if (spoken.toLowerCase().includes(needle)) return { found: true, steps: i, result: last, visited };
      // VoiceOver repeats the same phrase at the start/end of content.
      unchangedStreak = last.announcement.changed ? 0 : unchangedStreak + 1;
      if (unchangedStreak >= 3) break;
    }
    return { found: false, steps: visited.length, result: last, visited };
  }

  // ---------------------------------------------------------------- settings

  async getSettings(opts: { signal?: AbortSignal } = {}): Promise<VoiceOverSettings> {
    return this.mutex.runExclusive(async () => {
      const settings: VoiceOverSettings = {
        captionWindowEnabled: null,
        brailleWindowEnabled: null,
        cursorMagnification: null,
        appleScriptControlPreference: await this.readAppleScriptPreference(),
        voiceOverVersion: await this.readVersion(),
        notExposed: ["speechRate", "voice", "verbosity", "punctuation", "navigationMode"],
      };
      if (await this.isRunning(opts.signal)) {
        const raw = await this.vo(
          applescript`return {enabled of caption window, enabled of braille window, magnification of vo cursor}`,
          opts,
        );
        const [cap, braille, mag] = raw.split(",").map((s) => s.trim());
        settings.captionWindowEnabled = cap === "true";
        settings.brailleWindowEnabled = braille === "true";
        settings.cursorMagnification = mag !== undefined && mag !== "" && !Number.isNaN(Number(mag)) ? Number(mag) : null;
      }
      return settings;
    });
  }

  async setSettings(changes: SettableVoiceOverSettings, opts: { signal?: AbortSignal } = {}): Promise<VoiceOverSettings> {
    await this.mutex.runExclusive(async () => {
      await this.requireRunning(opts.signal);
      if (changes.captionWindowEnabled !== undefined) {
        await this.vo(applescript`set enabled of caption window to ${changes.captionWindowEnabled ? applescript`true` : applescript`false`}`, opts);
      }
      if (changes.brailleWindowEnabled !== undefined) {
        await this.vo(applescript`set enabled of braille window to ${changes.brailleWindowEnabled ? applescript`true` : applescript`false`}`, opts);
      }
      if (changes.cursorMagnification !== undefined) {
        if (changes.cursorMagnification < 1 || changes.cursorMagnification > 10) {
          throw new AutomationError(ErrorCode.INVALID_INPUT, "cursorMagnification must be between 1 and 10");
        }
        await this.vo(applescript`set magnification of vo cursor to ${num(changes.cursorMagnification)}`, opts);
      }
    });
    return this.getSettings(opts);
  }

  // ---------------------------------------------------------------- internals

  private async action(
    action: string,
    method: ExecutionMethod,
    script: AppleScriptSource,
    opts: CaptureOptions,
    targetApp: string = VO,
  ): Promise<ActionResult> {
    return this.mutex.runExclusive(async () => {
      await this.requireRunning(opts.signal);
      let before: string | null = null;
      try {
        before = await this.readLastPhrase(opts.signal);
      } catch {
        before = null;
      }
      if (targetApp === VO) {
        await this.vo(script, opts);
      } else {
        await this.runner.run(script, { target: targetApp, timeoutMs: opts.timeoutMs ?? this.commandTimeoutMs, ...(opts.signal ? { signal: opts.signal } : {}) });
      }
      const announcement = await this.captureAfter(before, opts);
      return { action, method, announcement };
    });
  }

  /** Poll `last phrase` until it changes and then holds steady. */
  private async captureAfter(before: string | null, opts: CaptureOptions): Promise<Announcement> {
    const settle = opts.settleTimeoutMs ?? 2_000;
    const stableMs = opts.stableMs ?? 350;
    const poll = opts.pollMs ?? 100;
    const t0 = this.clock.now();
    let current: string | null = null;
    let lastChangeAt = t0;
    let changed = false;
    try {
      while (true) {
        const phrase = await this.readLastPhrase(opts.signal);
        const now = this.clock.now();
        if (phrase !== current) {
          current = phrase;
          lastChangeAt = now;
        }
        if (!changed && before !== null && phrase !== before) changed = true;
        if (before === null) changed = true;
        if (changed && now - lastChangeAt >= stableMs) break;
        if (now - t0 >= settle) break;
        await this.clock.sleep(poll, opts.signal);
      }
    } catch (e) {
      if (current === null) return this.failedAnnouncement(e, t0);
    }
    return {
      text: current,
      changed,
      source: "voiceover-last-phrase",
      capturedAt: new Date(this.clock.now()).toISOString(),
      waitedMs: this.clock.now() - t0,
    };
  }

  private failedAnnouncement(e: unknown, t0: number): Announcement {
    const err = isAutomationError(e) ? e : new AutomationError(ErrorCode.APPLESCRIPT_ERROR, String(e));
    return {
      text: null,
      changed: false,
      source: "voiceover-last-phrase",
      capturedAt: new Date(this.clock.now()).toISOString(),
      waitedMs: this.clock.now() - t0,
      error: { code: err.code, message: err.message },
    };
  }

  private async readLastPhrase(signal?: AbortSignal): Promise<string> {
    await this.requireRunning(signal);
    return this.vo(applescript`return content of last phrase`, signal ? { signal } : {});
  }

  private async requireRunning(signal?: AbortSignal): Promise<void> {
    if (!(await this.isRunning(signal))) {
      throw new AutomationError(ErrorCode.VOICEOVER_NOT_RUNNING, "VoiceOver is not running", { remediation: Remediation.voiceOverNotRunning });
    }
  }

  private async probeAppleScript(signal?: AbortSignal): Promise<void> {
    await this.vo(applescript`return content of last phrase`, { timeoutMs: 5_000, ...(signal ? { signal } : {}) });
  }

  private vo(body: AppleScriptSource, opts: { signal?: AbortSignal; timeoutMs?: number }): Promise<string> {
    const script = applescript`tell application "VoiceOver"
with transaction
${body}
end transaction
end tell`;
    return this.runner.run(script, { target: VO, timeoutMs: opts.timeoutMs ?? this.commandTimeoutMs, ...(opts.signal ? { signal: opts.signal } : {}) });
  }

  private async readAppleScriptPreference(): Promise<boolean | null> {
    try {
      const r = await this.exec.run("defaults", ["read", "com.apple.VoiceOver4/default", "SCREnableAppleScript"], { timeoutMs: 5_000 });
      if (r.exitCode !== 0) return null;
      return r.stdout.trim() === "1";
    } catch {
      return null;
    }
  }

  private async readVersion(): Promise<string | null> {
    try {
      const r = await this.exec.run("defaults", ["read", "/System/Library/CoreServices/VoiceOver.app/Contents/Info", "CFBundleShortVersionString"], {
        timeoutMs: 5_000,
      });
      return r.exitCode === 0 ? r.stdout.trim() : null;
    } catch {
      return null;
    }
  }

  /** Exposed for workflows that need the web-area heuristic. */
  static isWebArea(announcement: string | null): boolean {
    return announcement !== null && WEB_AREA_MARKER.test(announcement);
  }
}
