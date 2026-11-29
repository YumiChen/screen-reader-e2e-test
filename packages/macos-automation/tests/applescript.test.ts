// MOCKED: no osascript is executed.
import { describe, expect, it } from "vitest";
import {
  AppleScriptSource,
  OsascriptRunner,
  applescript,
  classifyAppleScriptError,
  escapeAppleScriptString,
  keyword,
  num,
  parseOsStatus,
  str,
} from "../src/applescript.js";
import { ErrorCode } from "../src/errors.js";
import { FakeExec, ok } from "./helpers.js";

describe("escapeAppleScriptString", () => {
  it("quotes and escapes quotes and backslashes", () => {
    expect(escapeAppleScriptString('a"b\\c')).toBe('"a\\"b\\\\c"');
  });
  it("neutralises an injection attempt", () => {
    const evil = '" & (do shell script "rm -rf ~") & "';
    const s = applescript`set x to ${str(evil)}`;
    expect(s.text).toBe('set x to "\\" & (do shell script \\"rm -rf ~\\") & \\""');
  });
  it("rejects control characters and oversize strings", () => {
    expect(() => escapeAppleScriptString("a\u0000b")).toThrow(/control/);
    expect(() => escapeAppleScriptString("x".repeat(5000))).toThrow(/exceeds/);
  });
});

describe("keyword / num", () => {
  it("allows only allow-listed keywords", () => {
    expect(keyword("right", ["left", "right"] as const)).toEqual({ kind: "keyword", value: "right" });
    expect(() => keyword("right\ndo shell script" as "right", ["right"] as const)).toThrow();
    expect(() => keyword("up" as "right", ["right"] as const)).toThrow(/not allowed/);
  });
  it("rejects non-finite numbers", () => {
    expect(() => num(Number.NaN)).toThrow();
    expect(applescript`key code ${num(4)}`.text).toBe("key code 4");
  });
});

describe("classifyAppleScriptError", () => {
  it.each([
    ["execution error: Not authorized to send Apple events to VoiceOver. (-1743)", ErrorCode.AUTOMATION_PERMISSION_DENIED],
    ["execution error: System Events got an error: osascript is not allowed assistive access. (-1719)", ErrorCode.ACCESSIBILITY_PERMISSION_DENIED],
    ["execution error: VoiceOver got an error: AppleEvent timed out. (-1712)", ErrorCode.TIMEOUT],
    ["execution error: Application isn’t running. (-600)", ErrorCode.APP_NOT_RUNNING],
    ["execution error: something odd (-2741)", ErrorCode.APPLESCRIPT_ERROR],
  ])("%s", (stderr, code) => {
    expect(classifyAppleScriptError(stderr, "VoiceOver").code).toBe(code);
  });
  it("maps VoiceOver's generic handler failure to AppleScript-disabled with remediation", () => {
    const e = classifyAppleScriptError("execution error: VoiceOver got an error: AppleEvent handler failed. (-10000)", "VoiceOver");
    expect(e.code).toBe(ErrorCode.VOICEOVER_APPLESCRIPT_DISABLED);
    expect(e.details.remediation).toMatch(/VoiceOver Utility/);
    expect(e.toJSON()).not.toHaveProperty("stderr");
  });
  it("parses OSStatus", () => {
    expect(parseOsStatus("blah (-1743)\n")).toBe(-1743);
    expect(parseOsStatus("no code")).toBeUndefined();
  });
});

describe("OsascriptRunner", () => {
  it("passes the script on stdin wrapped in a timeout block", async () => {
    const exec = new FakeExec();
    let stdin = "";
    exec.handlers.osascript = (args, opts) => {
      expect(args).toEqual([]);
      stdin = opts.stdin ?? "";
      return ok("hello\n");
    };
    const out = await new OsascriptRunner(exec).run(applescript`return "hello"`, { timeoutMs: 3000 });
    expect(out).toBe("hello");
    expect(stdin).toBe('with timeout of 3 seconds\nreturn "hello"\nend timeout');
  });
  it("throws classified errors on non-zero exit", async () => {
    const exec = new FakeExec();
    exec.handlers.osascript = () => ({ stdout: "", stderr: "execution error: Not authorized to send Apple events to Safari. (-1743)", exitCode: 1 });
    await expect(new OsascriptRunner(exec).run(applescript`x`, { target: "Safari" })).rejects.toMatchObject({
      code: ErrorCode.AUTOMATION_PERMISSION_DENIED,
    });
  });
  it("refuses raw strings", async () => {
    await expect(new OsascriptRunner(new FakeExec()).run("do shell script \"id\"" as unknown as AppleScriptSource)).rejects.toMatchObject({
      code: ErrorCode.INVALID_INPUT,
    });
  });
});
