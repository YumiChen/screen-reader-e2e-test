import {
  createMacAutomation,
  isAutomationError,
  moveToWebContent,
  runPreflight,
  type ActionResult,
  type MacAutomation,
} from "@voiceover-testing/macos-automation";
import type { DriverEnvironment, FindResult, FindType, HealthResult, StepAnnouncement, VoiceOverDriver } from "../driver.js";

/** Runs scenarios directly on this Mac (self-hosted macOS runner). */
export class LocalDriver implements VoiceOverDriver {
  readonly kind = "local" as const;
  private readonly mac: MacAutomation;
  private startedVoiceOver = false;

  constructor(opts: { commandTimeoutMs?: number; stopVoiceOverAtEnd?: boolean } = {}) {
    this.mac = createMacAutomation({ commandTimeoutMs: opts.commandTimeoutMs ?? 15_000 });
    this.stopAtEnd = opts.stopVoiceOverAtEnd ?? true;
  }
  private readonly stopAtEnd: boolean;

  private wrap = async (action: string, fn: () => Promise<ActionResult>): Promise<StepAnnouncement> => {
    try {
      const r = await fn();
      return {
        text: r.announcement.text,
        changed: r.announcement.changed,
        action: r.action,
        method: r.method,
        ...(r.announcement.error ? { error: r.announcement.error } : {}),
      };
    } catch (e) {
      return { text: null, changed: false, action, error: isAutomationError(e) ? { code: e.code, message: e.message } : { code: "ERROR", message: String(e) } };
    }
  };

  async healthCheck(): Promise<HealthResult> {
    const r = await runPreflight({ exec: this.mac.exec, runner: this.mac.runner, probePermissions: true });
    return { ready: r.ok, failures: r.checks.filter((c) => c.status === "fail").map((c) => `${c.title}: ${c.remediation ?? c.detail}`) };
  }
  async openSession(): Promise<void> {}
  async closeSession(): Promise<void> {
    if (this.startedVoiceOver && this.stopAtEnd) await this.mac.voiceOver.stop().catch(() => undefined);
  }

  async startVoiceOver(): Promise<StepAnnouncement> {
    try {
      const r = await this.mac.voiceOver.start();
      if (!r.alreadyRunning) this.startedVoiceOver = true;
      const a = await this.mac.voiceOver.currentAnnouncement();
      return { text: a.text, changed: false, action: "start", method: "applescript" };
    } catch (e) {
      return { text: null, changed: false, action: "start", error: isAutomationError(e) ? { code: e.code, message: e.message } : { code: "ERROR", message: String(e) } };
    }
  }

  async openUrl(url: string, opts: { moveToWebContent: boolean }): Promise<StepAnnouncement> {
    try {
      const load = await this.mac.safari.openUrl(url);
      const limitations = load.loadDetection === "timeout" ? ["Page did not settle before timeout"] : [];
      if (opts.moveToWebContent) {
        const r = await moveToWebContent(this.mac.voiceOver, this.mac.safari);
        if (!r.found || !r.interact) return { text: null, changed: false, action: "open_url", error: { code: "ELEMENT_NOT_FOUND", message: "VoiceOver never announced the web area" } };
        return { text: r.interact.announcement.text, changed: r.interact.announcement.changed, action: "open_url", method: "applescript", limitations };
      }
      const a = await this.mac.voiceOver.currentAnnouncement();
      return { text: a.text, changed: a.changed, action: "open_url", method: "applescript", limitations };
    } catch (e) {
      return { text: null, changed: false, action: "open_url", error: isAutomationError(e) ? { code: e.code, message: e.message } : { code: "ERROR", message: String(e) } };
    }
  }

  async moveToWebContent(): Promise<StepAnnouncement> {
    try {
      const r = await moveToWebContent(this.mac.voiceOver, this.mac.safari);
      if (!r.found || !r.interact) return { text: null, changed: false, action: "move_to_web_content", error: { code: "ELEMENT_NOT_FOUND", message: "VoiceOver never announced the web area" } };
      return { text: r.interact.announcement.text, changed: r.interact.announcement.changed, action: "move_to_web_content", method: "applescript" };
    } catch (e) {
      return { text: null, changed: false, action: "move_to_web_content", error: isAutomationError(e) ? { code: e.code, message: e.message } : { code: "ERROR", message: String(e) } };
    }
  }

  move(kind: "next" | "previous" | "first" | "last") {
    const vo = this.mac.voiceOver;
    const fn = kind === "next" ? () => vo.move("right") : kind === "previous" ? () => vo.move("left") : kind === "first" ? () => vo.moveTo("first item") : () => vo.moveTo("last item");
    return this.wrap(`move_${kind}`, fn);
  }
  activate() {
    return this.wrap("activate", () => this.mac.voiceOver.activate());
  }
  interact() {
    return this.wrap("interact", () => this.mac.voiceOver.interact());
  }
  stopInteracting() {
    return this.wrap("stop_interacting", () => this.mac.voiceOver.stopInteracting());
  }
  async currentAnnouncement(): Promise<StepAnnouncement> {
    const a = await this.mac.voiceOver.currentAnnouncement();
    return { text: a.text, changed: a.changed, action: "get_current_announcement", method: "applescript", ...(a.error ? { error: a.error } : {}) };
  }

  async find(type: FindType, direction: "next" | "previous"): Promise<FindResult> {
    const a = await this.wrap(`find_${direction}_${type}`, () => this.mac.voiceOver.find(type, direction));
    return { ...a, found: !a.error && a.changed, steps: 1, visited: a.text ? [a.text] : [] };
  }

  async findByText(text: string, opts: { maxSteps: number; type?: FindType; direction?: "next" | "previous" }): Promise<FindResult> {
    try {
      const r = await this.mac.voiceOver.findByText(text, { maxSteps: opts.maxSteps, direction: opts.direction ?? "next", ...(opts.type ? { target: opts.type } : {}) });
      return {
        text: r.result?.announcement.text ?? null,
        changed: r.result?.announcement.changed ?? false,
        action: "find_by_text",
        ...(r.result ? { method: r.result.method } : {}),
        found: r.found,
        steps: r.steps,
        visited: r.visited,
      };
    } catch (e) {
      return { text: null, changed: false, action: "find_by_text", found: false, steps: 0, visited: [], error: isAutomationError(e) ? { code: e.code, message: e.message } : { code: "ERROR", message: String(e) } };
    }
  }

  async environment(): Promise<DriverEnvironment> {
    const r = await runPreflight({ exec: this.mac.exec, runner: this.mac.runner, probePermissions: false });
    const settings = await this.mac.voiceOver.getSettings().catch(() => null);
    return {
      os: "macOS",
      osVersion: r.environment.macosVersion,
      screenReader: "VoiceOver",
      voiceOverVersion: r.environment.voiceOverVersion,
      browser: "Safari",
      browserVersion: r.environment.safariVersion,
      voiceOverSettings: settings as unknown as Record<string, unknown> | null,
      driver: "local",
    };
  }
}
