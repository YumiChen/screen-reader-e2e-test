import { describe, expect, it } from "vitest";
import { NodeSafeExec } from "../src/exec.js";
import { ErrorCode } from "../src/errors.js";

describe("NodeSafeExec allow-list", () => {
  const exec = new NodeSafeExec(2000);
  it.each([
    ["defaults", ["write", "com.apple.VoiceOver4/default", "SCREnableAppleScript", "-bool", "true"]],
    ["pgrep", ["-f", "anything"]],
    ["osascript", ["-e", "do shell script \"id\""]],
    ["launchctl", ["bootout", "gui/501"]],
    ["voiceOverStarter", ["--evil"]],
  ] as const)("rejects %s %j", async (bin, args) => {
    await expect(exec.run(bin, args)).rejects.toMatchObject({ code: ErrorCode.EXEC_NOT_ALLOWED });
  });
  it("rejects unknown binaries", async () => {
    await expect(exec.run("bash" as never, ["-c", "id"])).rejects.toMatchObject({ code: ErrorCode.EXEC_NOT_ALLOWED });
  });
  it("honours an already-aborted signal", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(exec.run("uname", ["-m"], { signal: ac.signal })).rejects.toMatchObject({ code: ErrorCode.CANCELLED });
  });
  it.runIf(process.platform !== "win32")("runs an allowed binary", async () => {
    const r = await exec.run("uname", ["-s"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim().length).toBeGreaterThan(0);
  });
});
