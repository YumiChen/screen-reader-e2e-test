// MOCKED: VoiceOver is simulated with scripted `last phrase` values.
import { describe, expect, it } from "vitest";
import { ErrorCode } from "../src/errors.js";
import { SafariController } from "../src/safari.js";
import { VoiceOverController } from "../src/voiceover.js";
import { moveToWebContent } from "../src/workflows.js";
import { FakeClock, FakeExec, ScriptedRunner, ok, voiceOverSim } from "./helpers.js";

function setup(phrases: string[] = [], initial = "Safari") {
  const exec = new FakeExec();
  const runner = new ScriptedRunner();
  const clock = new FakeClock();
  const sim = voiceOverSim(runner, phrases, initial);
  const vo = new VoiceOverController({ runner, exec, clock });
  return { exec, runner, clock, sim, vo };
}

describe("VoiceOverController", () => {
  it("refuses to act when VoiceOver isn't running, without sending Apple events", async () => {
    const { vo, exec, runner } = setup();
    exec.voiceOverRunning = false;
    await expect(vo.move("right")).rejects.toMatchObject({ code: ErrorCode.VOICEOVER_NOT_RUNNING });
    expect(runner.scripts).toHaveLength(0);
  });

  it("moves right and captures VoiceOver's new last phrase", async () => {
    const { vo, runner } = setup(["Email address, required, edit text"]);
    const r = await vo.move("right");
    expect(r).toMatchObject({ action: "move_right", method: "applescript" });
    expect(r.announcement).toMatchObject({ text: "Email address, required, edit text", changed: true, source: "voiceover-last-phrase" });
    expect(runner.scripts.some((s) => s.includes("tell vo cursor to move right"))).toBe(true);
    expect(runner.scripts.every((s) => s.startsWith('tell application "VoiceOver"'))).toBe(true);
  });

  it("reports changed=false when the phrase didn't change", async () => {
    const { vo } = setup([], "End of content");
    const r = await vo.move("right", { settleTimeoutMs: 500 });
    expect(r.announcement).toMatchObject({ text: "End of content", changed: false });
  });

  it("returns text=null with an error instead of inventing an announcement", async () => {
    const exec = new FakeExec();
    const runner = new ScriptedRunner();
    let reads = 0;
    runner.on(/content of last phrase/, () => {
      reads++;
      if (reads === 1) return "before";
      throw Object.assign(new Error("x"), {});
    });
    runner.on(/move/, "");
    const vo = new VoiceOverController({ runner, exec, clock: new FakeClock() });
    const r = await vo.move("right");
    expect(r.announcement.text).toBeNull();
    expect(r.announcement.error).toBeDefined();
  });

  it("waits for the phrase to stabilise", async () => {
    const exec = new FakeExec();
    const runner = new ScriptedRunner();
    const clock = new FakeClock();
    const start = clock.now();
    runner.on(/content of last phrase/, () => {
      const dt = clock.now() - start;
      return dt < 100 ? "old" : dt < 300 ? "Sub" : "Submit, button";
    });
    runner.on(/move/, "");
    const vo = new VoiceOverController({ runner, exec, clock });
    const r = await vo.move("right", { stableMs: 300 });
    expect(r.announcement.text).toBe("Submit, button");
  });

  it("sends heading navigation as a VoiceOver Commander command", async () => {
    const { vo, runner } = setup(["Sign in, heading level 1"]);
    const r = await vo.find("heading", "next");
    expect(r.method).toBe("commander");
    expect(runner.scripts.some((s) => s.includes('tell commander to perform command "find next heading"'))).toBe(true);
  });

  it("sends previous-link and next text field via Commander", async () => {
    const { vo, runner } = setup(["Home, link", "Email address, edit text"]);
    await vo.find("link", "previous");
    await vo.find("textField", "next");
    expect(runner.scripts.some((s) => s.includes('tell commander to perform command "find previous link"'))).toBe(true);
    expect(runner.scripts.some((s) => s.includes('tell commander to perform command "find next text field"'))).toBe(true);
  });

  it("uses commander for landmarks and buttons", async () => {
    const { vo, runner } = setup(["main, landmark"]);
    const r = await vo.find("landmark", "next");
    expect(r.method).toBe("commander");
    expect(runner.scripts.some((s) => s.includes('tell commander to perform command "find next landmark"'))).toBe(true);
  });

  it("rejects commander commands outside the allow-list", () => {
    const { vo } = setup();
    expect(() => vo.commander("open voiceover utility" as never)).toThrow(/not allowed/);
  });

  it("findByText stops at the first announcement containing the text", async () => {
    const { vo } = setup(["Sign in, heading level 1", "Email address, edit text", "Password, secure edit text"]);
    const r = await vo.findByText("password");
    expect(r.found).toBe(true);
    expect(r.steps).toBe(3);
    expect(r.visited).toHaveLength(3);
  });

  it("findByText gives up when VoiceOver stops producing new output", async () => {
    const { vo } = setup(["A", "B"]);
    const r = await vo.findByText("zzz", { maxSteps: 50, settleTimeoutMs: 200 });
    expect(r.found).toBe(false);
    expect(r.steps).toBeLessThan(10);
  });

  it("start launches VoiceOverStarter and waits for AppleScript readiness", async () => {
    const { vo, exec } = setup();
    exec.voiceOverRunning = false;
    const r = await vo.start();
    expect(r.alreadyRunning).toBe(false);
    expect(exec.calls.some((c) => c.binary === "voiceOverStarter")).toBe(true);
  });

  it("start surfaces AppleScript-disabled immediately", async () => {
    const exec = new FakeExec();
    const runner = new ScriptedRunner();
    const { AutomationError } = await import("../src/errors.js");
    runner.on(/last phrase/, () => {
      throw new AutomationError(ErrorCode.VOICEOVER_APPLESCRIPT_DISABLED, "disabled");
    });
    const vo = new VoiceOverController({ runner, exec, clock: new FakeClock() });
    await expect(vo.start()).rejects.toMatchObject({ code: ErrorCode.VOICEOVER_APPLESCRIPT_DISABLED });
  });

  it("stop is a no-op when not running", async () => {
    const { vo, exec, runner } = setup();
    exec.voiceOverRunning = false;
    expect(await vo.stop()).toEqual({ wasRunning: false });
    expect(runner.scripts).toHaveLength(0);
  });

  it("reads and writes the AppleScript-exposed settings", async () => {
    const { vo, runner, exec } = setup();
    exec.handlers.defaults = (args) => (args[2] === "SCREnableAppleScript" ? ok("1\n") : ok("10\n"));
    runner.on(/return \{enabled of caption window/, "true, false, 1.0");
    runner.on(/set enabled of caption window to false/, "");
    const s = await vo.getSettings();
    expect(s).toMatchObject({ captionWindowEnabled: true, brailleWindowEnabled: false, cursorMagnification: 1, appleScriptControlPreference: true, voiceOverVersion: "10" });
    expect(s.notExposed).toContain("speechRate");
    await vo.setSettings({ captionWindowEnabled: false });
    expect(runner.scripts).toContain('tell application "VoiceOver"\nwith transaction\nset enabled of caption window to false\nend transaction\nend tell');
    await expect(vo.setSettings({ cursorMagnification: 99 })).rejects.toMatchObject({ code: ErrorCode.INVALID_INPUT });
  });

  it("identifies the web area from VoiceOver's own wording", () => {
    expect(VoiceOverController.isWebArea("Sign in – Demo, HTML content")).toBe(true);
    expect(VoiceOverController.isWebArea("Toolbar")).toBe(false);
  });

  it("moveToWebContent unwinds active interaction when already inside a dialog/web area", async () => {
    const exec = new FakeExec();
    const runner = new ScriptedRunner();
    const clock = new FakeClock();
    runner.on(/return u & \(character id 9\) & t/, "http://127.0.0.1:4173/signin.html\tSign in");
    runner.on(/tell application "Safari" to activate/, "");
    let phrase = "Sign-in help web dialog with 3 items Close button";
    const unwind = ["Out of Sign-in help web dialog", "Out of Sign in – VoiceOver Demo web content"];
    runner.on(/content of last phrase/, () => phrase);
    runner.on(/move out of item/, () => {
      phrase = unwind.shift() ?? phrase;
      return "";
    });
    runner.on(/move into item/, () => {
      phrase = "In Sign in – VoiceOver Demo web content banner";
      return "";
    });
    const vo = new VoiceOverController({ runner, exec, clock });
    const safari = new SafariController({ runner, clock });
    const r = await moveToWebContent(vo, safari);
    expect(r.found).toBe(true);
    expect(r.interact?.announcement.text).toBe("In Sign in – VoiceOver Demo web content banner");
  });
});
