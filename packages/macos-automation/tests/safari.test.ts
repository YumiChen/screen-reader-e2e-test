// MOCKED: Safari is simulated.
import { describe, expect, it } from "vitest";
import { ErrorCode } from "../src/errors.js";
import { SafariController, validateUrl } from "../src/safari.js";
import { FakeClock, ScriptedRunner } from "./helpers.js";

describe("validateUrl", () => {
  it("accepts http(s)", () => {
    expect(validateUrl("https://example.com/a?b=1").href).toBe("https://example.com/a?b=1");
  });
  it.each(["file:///etc/passwd", "javascript:alert(1)", "https://user:pw@example.com", "not a url", ""])("rejects %s", (u) => {
    expect(() => validateUrl(u)).toThrow();
  });
  it("enforces the host allow-list with wildcards", () => {
    expect(() => validateUrl("https://app.staging.example.com", ["*.example.com"])).not.toThrow();
    expect(() => validateUrl("https://example.com", ["*.example.com"])).not.toThrow();
    expect(() => validateUrl("https://evil.com", ["*.example.com", "localhost"])).toThrow(/allowed host/);
  });
});

describe("SafariController", () => {
  it("opens the URL with an escaped literal and waits for URL+title to settle", async () => {
    const runner = new ScriptedRunner();
    const clock = new FakeClock();
    const t0 = clock.now();
    runner.on(/set URL of front document to/, "");
    runner.on(/return u & \(character id 9\) & t/, () => (clock.now() - t0 < 300 ? "about:blank\t" : "http://localhost:4173/signin\tSign in – Demo"));
    const safari = new SafariController({ runner, clock });
    const r = await safari.openUrl('http://localhost:4173/signin');
    expect(r).toMatchObject({ url: "http://localhost:4173/signin", title: "Sign in – Demo", loadDetection: "url-and-title-stable" });
    expect(runner.scripts[0]).toContain('set URL of front document to "http://localhost:4173/signin"');
  });

  it("reports timeout honestly when the title never appears", async () => {
    const runner = new ScriptedRunner();
    runner.on(/set URL/, "").on(/return u & \(character id 9\) & t/, "http://x.test/\t");
    const r = await new SafariController({ runner, clock: new FakeClock() }).openUrl("http://x.test/", { loadTimeoutMs: 2000 });
    expect(r.loadDetection).toBe("timeout");
  });

  it("maps sentinels to structured errors", async () => {
    const runner = new ScriptedRunner();
    runner.on(/return u & \(character id 9\) & t/, "__VO_SAFARI_NOT_RUNNING__");
    await expect(new SafariController({ runner }).getState()).rejects.toMatchObject({ code: ErrorCode.SAFARI_NOT_RUNNING });
    const r2 = new ScriptedRunner().on(/return u & \(character id 9\) & t/, "__VO_SAFARI_NO_WINDOW__");
    await expect(new SafariController({ runner: r2 }).getState()).rejects.toMatchObject({ code: ErrorCode.NO_SAFARI_WINDOW });
  });

  it("checks running state without launching Safari", async () => {
    const runner = new ScriptedRunner().on(/is running/, "false");
    expect(await new SafariController({ runner }).isRunning()).toBe(false);
    expect(runner.scripts[0]).toBe('return application "Safari" is running');
  });
});
