/**
 * REAL macOS + VoiceOver. Not mocked.
 *
 * Runs only when VO_REAL_MACOS=1 on darwin. It starts VoiceOver (it will speak
 * and take over keyboard navigation), opens Safari, and reads real
 * announcements. Prerequisites: `vo-preflight` reports READY, and the sample
 * app is served at VO_SAMPLE_URL (default http://127.0.0.1:4173/signin.html).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMacAutomation, moveToWebContent, runPreflight } from "../../src/index.js";

const enabled = process.platform === "darwin" && process.env["VO_REAL_MACOS"] === "1";
const url = process.env["VO_SAMPLE_URL"] ?? "http://127.0.0.1:4173/signin.html";

describe.runIf(enabled)("real VoiceOver (macOS)", { timeout: 120_000 }, () => {
  const mac = createMacAutomation({ commandTimeoutMs: 20_000 });
  let startedHere = false;

  beforeAll(async () => {
    const pre = await runPreflight({ exec: mac.exec, runner: mac.runner, probePermissions: true });
    const failed = pre.checks.filter((c) => c.status === "fail");
    if (failed.length) throw new Error(`Preflight failed:\n${failed.map((c) => `${c.title}: ${c.remediation ?? c.detail}`).join("\n")}`);
    const r = await mac.voiceOver.start();
    startedHere = !r.alreadyRunning;
  });

  afterAll(async () => {
    if (startedHere) await mac.voiceOver.stop().catch(() => undefined);
  });

  it("reads VoiceOver's last phrase", async () => {
    const a = await mac.voiceOver.currentAnnouncement();
    expect(a.error).toBeUndefined();
    expect(typeof a.text).toBe("string");
  });

  it("opens the sample page and moves into web content", async () => {
    const load = await mac.safari.openUrl(url);
    expect(load.title).toMatch(/Sign in/);
    const r = await moveToWebContent(mac.voiceOver, mac.safari);
    console.log("web content search visited:", r.visited);
    expect(r.found).toBe(true);
  });

  it("navigates to the email field and captures a real announcement", async () => {
    const r = await mac.voiceOver.findByText("Email address", { maxSteps: 40 });
    console.log("visited:", r.visited);
    expect(r.found).toBe(true);
    expect(r.result!.announcement.text).toMatch(/Email address/);
  });

  it("jumps to the next heading via VO keystroke", async () => {
    await mac.voiceOver.moveTo("first item");
    const r = await mac.voiceOver.find("heading", "next");
    console.log("heading announcement:", r.announcement.text);
    expect(r.announcement.text).toMatch(/heading/i);
  });

  it("reads text under the VO cursor", async () => {
    const t = await mac.voiceOver.textUnderCursor();
    expect(t.length).toBeGreaterThan(0);
  });
});

describe.skipIf(enabled)("real VoiceOver (macOS)", () => {
  it.skip("skipped: set VO_REAL_MACOS=1 on a prepared Mac to run", () => undefined);
});
