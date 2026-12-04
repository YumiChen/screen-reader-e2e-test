// MOCKED: preflight logic with fake exec/AppleScript.
import { describe, expect, it, vi } from "vitest";
import { AutomationError, ErrorCode } from "../src/errors.js";
import { FakeExec, ScriptedRunner, ok } from "./helpers.js";

vi.mock("node:os", async (orig) => {
  const real = await orig<typeof import("node:os")>();
  return { ...real, platform: vi.fn(() => "darwin"), userInfo: vi.fn(() => ({ username: "runner" })) };
});
vi.mock("node:fs/promises", async (orig) => {
  const real = await orig<typeof import("node:fs/promises")>();
  return { ...real, access: vi.fn(async (p: string) => { if (String(p).includes(".VoiceOverAppleScriptEnabled")) throw new Error("ENOENT"); }) };
});

const { runPreflight, formatPreflight } = await import("../src/permissions.js");
const os = await import("node:os");

function macExec(over: Partial<Record<string, string>> = {}) {
  const exec = new FakeExec();
  exec.voiceOverRunning = false;
  exec.handlers.sw_vers = (a) => ok(a[0] === "-buildVersion" ? "24G517" : "15.7.4");
  exec.handlers.uname = () => ok("arm64");
  exec.handlers.sysctl = () => ok(over.vmm ?? "0");
  exec.handlers.launchctl = () => ok(over.session ?? "Aqua");
  exec.handlers.stat = () => ok(over.console ?? "runner");
  exec.handlers.csrutil = () => ok("System Integrity Protection status: enabled.");
  exec.handlers.defaults = (a) => (a[2] === "SCREnableAppleScript" ? (over.as ? ok(over.as) : { stdout: "", stderr: "does not exist", exitCode: 1 }) : ok("10"));
  exec.handlers.xcodeSelect = () => ok("/Library/Developer/CommandLineTools");
  return exec;
}

describe("runPreflight", () => {
  it("fails with actionable remediation when AppleScript control is off", async () => {
    const runner = new ScriptedRunner().on(/System Events/, "").on(/is running/, "false");
    const r = await runPreflight({ exec: macExec(), runner });
    expect(r.ok).toBe(false);
    const c = r.checks.find((x) => x.id === "voiceover-applescript")!;
    expect(c.status).toBe("fail");
    expect(c.provisioning).toBe("interactive");
    expect(c.remediation).toMatch(/VoiceOver Utility/);
    expect(r.checks.find((x) => x.id === "automation-voiceover")!.status).toBe("skip");
    expect(formatPreflight(r)).toMatch(/NOT READY/);
  });

  it("flags a non-GUI session and VMs", async () => {
    const runner = new ScriptedRunner().on(/System Events/, "").on(/is running/, "false");
    const r = await runPreflight({ exec: macExec({ session: "Background", vmm: "1" }), runner });
    expect(r.checks.find((x) => x.id === "gui-session")!.status).toBe("fail");
    expect(r.checks.find((x) => x.id === "hardware")!.status).toBe("warn");
  });

  it("reports missing Accessibility permission from the probe", async () => {
    const runner = new ScriptedRunner()
      .on(/System Events/, () => { throw new AutomationError(ErrorCode.ACCESSIBILITY_PERMISSION_DENIED, "no", { remediation: "grant it" }); })
      .on(/is running/, "false");
    const r = await runPreflight({ exec: macExec({ as: "1" }), runner });
    const c = r.checks.find((x) => x.id === "accessibility")!;
    expect(c).toMatchObject({ status: "fail", remediation: "grant it" });
  });

  it("refuses on non-macOS", async () => {
    vi.mocked(os.platform).mockReturnValueOnce("linux");
    const r = await runPreflight({ exec: new FakeExec(), runner: new ScriptedRunner() });
    expect(r.ok).toBe(false);
    expect(r.checks[0]!.id).toBe("platform");
  });

  it("passes AppleScript check when the SIP db marker exists even if SCREnableAppleScript is unset (macOS 15+)", async () => {
    const runner = new ScriptedRunner().on(/System Events/, "").on(/is running/, "false");
    const r = await runPreflight({ exec: macExec(), runner, fileExists: async () => true });
    expect(r.ok).toBe(true);
    expect(r.checks.find((x) => x.id === "voiceover-applescript")!.status).toBe("pass");
  });
});
