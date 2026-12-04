/** MOCKED driver. Announcements are fixtures, not VoiceOver output. */
import type { DriverEnvironment, FindResult, FindType, HealthResult, StepAnnouncement, VoiceOverDriver } from "../src/driver.js";

export class FakeDriver implements VoiceOverDriver {
  readonly kind = "mcp" as const;
  cursor = 0;
  calls: string[] = [];
  ready = true;
  failCapture = false;
  constructor(public items: string[]) {}
  private ann(action: string): StepAnnouncement {
    this.calls.push(action);
    if (this.failCapture) return { text: null, changed: false, action, error: { code: "ANNOUNCEMENT_NOT_CAPTURED", message: "nope" } };
    return { text: this.items[this.cursor] ?? null, changed: true, action, method: "applescript" };
  }
  async healthCheck(): Promise<HealthResult> { return { ready: this.ready, failures: this.ready ? [] : ["VoiceOver AppleScript control: enable it"] }; }
  async openSession() { this.calls.push("open"); }
  async closeSession() { this.calls.push("close"); }
  async startVoiceOver() { return this.ann("start"); }
  async openUrl(url: string) { this.cursor = 0; return this.ann(`open:${url}`); }
  async moveToWebContent() { return this.ann("web"); }
  async move(kind: "next" | "previous" | "first" | "last") {
    this.cursor = kind === "next" ? Math.min(this.cursor + 1, this.items.length - 1) : kind === "previous" ? Math.max(0, this.cursor - 1) : kind === "first" ? 0 : this.items.length - 1;
    return this.ann(`move_${kind}`);
  }
  async activate() { return this.ann("activate"); }
  async interact() { return this.ann("interact"); }
  async stopInteracting() { return this.ann("stop"); }
  async currentAnnouncement() { return this.ann("current"); }
  async find(type: FindType, direction: "next" | "previous"): Promise<FindResult> {
    const i = this.items.findIndex((t, idx) => idx > this.cursor && t.includes(type));
    if (i >= 0) this.cursor = i;
    return { ...this.ann(`find_${direction}_${type}`), found: i >= 0, steps: 1, visited: [] };
  }
  async findByText(text: string, opts: { maxSteps: number; type?: FindType }): Promise<FindResult> {
    const visited: string[] = [];
    const action = opts.type ? `find_text:${opts.type}` : "find_text";
    for (let s = 1; s <= opts.maxSteps && this.cursor < this.items.length - 1; s++) {
      this.cursor++;
      visited.push(this.items[this.cursor]!);
      if (this.items[this.cursor]!.toLowerCase().includes(text.toLowerCase())) return { ...this.ann(action), found: true, steps: s, visited };
    }
    return { ...this.ann(action), found: false, steps: visited.length, visited };
  }
  async environment(): Promise<DriverEnvironment> {
    return { os: "macOS", osVersion: "15.7.4", screenReader: "VoiceOver", voiceOverVersion: "10", browser: "Safari", browserVersion: "18.6", voiceOverSettings: { captionWindowEnabled: false }, driver: "mcp" };
  }
}
