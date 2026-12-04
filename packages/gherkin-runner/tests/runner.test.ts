// MOCKED: FakeDriver supplies fixture announcements.
import { describe, expect, it } from "vitest";
import { RunnerConfigSchema, resolvePage } from "../src/config.js";
import { parseFeature } from "../src/parser.js";
import { toHtml } from "../src/report/html.js";
import { runSuite } from "../src/runner.js";
import { findStep } from "../src/steps.js";
import { FakeDriver } from "./fakeDriver.js";

const ITEMS = ["Sign in – Demo, HTML content", "Sign in, heading level 1", "Email address, required, edit text", "Password, secure edit text", "Sign in, button"];
const config = RunnerConfigSchema.parse({ baseUrl: "http://localhost:4173", pages: { "sign-in": "/signin.html" } });

const FEATURE = `
Feature: Sign-in accessibility

  Background:
    Given VoiceOver is running
    And I am on the sign-in page

  Scenario: Email field is announced correctly
    When I navigate to the "Email address" field
    Then the announcement should contain "Email address"
    And the announcement should contain "edit text"

  Scenario: Password field is announced correctly
    When I navigate to the password field
    Then the announcement should contain "Password"
    And the announcement should contain "secure text field"

  @optional
  Scenario: Advisory check
    When I move to the next item
    Then the announcement should contain "nonexistent"

  Scenario Outline: Headings
    When I move to the next <type>
    Then the announcement should contain "<expected>"
    Examples:
      | type    | expected        |
      | heading | heading level 1 |
`;

describe("parser", () => {
  it("expands Background and Scenario Outline into pickles with keywords", () => {
    const sc = parseFeature(FEATURE, "sign-in.feature");
    expect(sc.map((s) => s.name)).toEqual(["Email field is announced correctly", "Password field is announced correctly", "Advisory check", "Headings"]);
    expect(sc[0]!.steps[0]).toEqual({ keyword: "Given", text: "VoiceOver is running" });
    expect(sc[0]!.steps).toHaveLength(5);
    expect(sc[3]!.steps[2]!.text).toBe("When I move to the next heading".replace("When ", ""));
    expect(sc[2]!.tags).toEqual(["@optional"]);
  });
});

describe("steps", () => {
  it.each([
    "VoiceOver is running",
    "I am on the sign-in page",
    'I am on the "sign in" page',
    'I navigate to the "Email address" field',
    "I navigate to the password field",
    "I move to the next item",
    "I move to the previous form control",
    "I activate the current item",
    'the announcement should contain "x \\"quoted\\""',
    "the announcement should match /Email.*edit text/",
    "I wait 200 ms",
  ])("matches: %s", (t) => expect(findStep(t)).not.toBeNull());
  it("does not match unknown phrasing", () => expect(findStep("I do something odd")).toBeNull());
});

describe("runSuite", () => {
  it("evaluates assertions deterministically and reports expected vs actual", async () => {
    const d = new FakeDriver(ITEMS);
    const r = await runSuite(parseFeature(FEATURE, "f.feature"), { suiteName: "sign-in-accessibility", config, driver: d });
    const [email, password, advisory, headings] = r.scenarios;
    expect(email).toMatchObject({ status: "passed", expected: ["Email address", "edit text"], actual: "Email address, required, edit text", mandatory: true });
    // VoiceOver says "secure edit text", not "secure text field". This fails, as it should.
    expect(password!.status).toBe("failed");
    expect(password!.steps.at(-1)!.assertion).toMatchObject({ expected: "secure text field", actual: "Password, secure edit text", passed: false });
    expect(advisory).toMatchObject({ status: "failed", mandatory: false });
    expect(headings!.status).toBe("passed");
    expect(r.status).toBe("failed");
    expect(r.summary).toMatchObject({ total: 4, passed: 2, failed: 2, optionalFailures: 1 });
    expect(r.environment).toMatchObject({ screenReader: "VoiceOver", browser: "Safari", voiceOverVersion: "10" });
    expect(d.calls).toContain("open:http://localhost:4173/signin.html");
    expect(d.calls).toContain("find_text:textField");
    expect(d.calls.at(-1)).toBe("close");
  });

  it("passes the suite when only optional scenarios fail", async () => {
    const f = `Feature: X\n  Scenario: ok\n    Given VoiceOver is running\n    And I am on the sign-in page\n    When I navigate to "Email"\n    Then the announcement should contain "email"\n  @optional\n  Scenario: meh\n    Given I am on the sign-in page\n    Then the announcement should contain "zzz"\n`;
    const r = await runSuite(parseFeature(f, "x"), { suiteName: "x", config, driver: new FakeDriver(ITEMS) });
    expect(r.status).toBe("passed");
  });

  it("never passes a step when the announcement wasn't captured", async () => {
    const d = new FakeDriver(ITEMS);
    d.failCapture = true;
    const f = `Feature: X\n  Scenario: s\n    Given I am on the sign-in page\n    Then the announcement should contain "Sign in"\n`;
    const r = await runSuite(parseFeature(f, "x"), { suiteName: "x", config, driver: d });
    expect(r.scenarios[0]!.status).toBe("error");
    expect(r.status).toBe("failed");
  });

  it("treats assertion against a null announcement as error", async () => {
    const f = `Feature: X\n  Scenario: s\n    Then the announcement should contain "anything"\n`;
    const r = await runSuite(parseFeature(f, "x"), { suiteName: "x", config, driver: new FakeDriver(ITEMS) });
    expect(r.scenarios[0]!.status).toBe("error");
    expect(r.scenarios[0]!.steps[0]!.assertion!.actual).toBeNull();
  });

  it("marks scenarios without assertions as error", async () => {
    const f = `Feature: X\n  Scenario: s\n    Given VoiceOver is running\n`;
    const r = await runSuite(parseFeature(f, "x"), { suiteName: "x", config, driver: new FakeDriver(ITEMS) });
    expect(r.scenarios[0]).toMatchObject({ status: "error", error: expect.stringMatching(/no assertions/) });
  });

  it("fails undefined steps and skips the rest", async () => {
    const f = `Feature: X\n  Scenario: s\n    Given I do a weird thing\n    Then the announcement should contain "x"\n`;
    const r = await runSuite(parseFeature(f, "x"), { suiteName: "x", config, driver: new FakeDriver(ITEMS) });
    expect(r.scenarios[0]!.steps.map((s) => s.status)).toEqual(["undefined", "skipped"]);
  });

  it("reports every scenario as error when the worker isn't ready", async () => {
    const d = new FakeDriver(ITEMS);
    d.ready = false;
    const r = await runSuite(parseFeature(FEATURE, "f"), { suiteName: "x", config, driver: d });
    expect(r.status).toBe("error");
    expect(r.error).toMatch(/AppleScript/);
    expect(r.scenarios.every((s) => s.status === "error")).toBe(true);
  });

  it("honours @skip and tag filters", async () => {
    const f = `Feature: X\n  @skip\n  Scenario: a\n    Then the announcement should contain "x"\n  @smoke\n  Scenario: b\n    Given I am on the sign-in page\n    Then the announcement should contain "sign in"\n`;
    const r = await runSuite(parseFeature(f, "x"), { suiteName: "x", config, driver: new FakeDriver(ITEMS) });
    expect(r.scenarios[0]!.status).toBe("skipped");
    const r2 = await runSuite(parseFeature(f, "x"), { suiteName: "x", config, driver: new FakeDriver(ITEMS), tags: ["@smoke"] });
    expect(r2.scenarios.map((s) => s.name)).toEqual(["b"]);
  });
});

describe("HTML report", () => {
  it("escapes announcement content", async () => {
    const d = new FakeDriver(["<img src=x onerror=alert(1)>", "<script>alert(1)</script>, button"]);
    const f = `Feature: X\n  Scenario: s\n    Given I am on the sign-in page\n    When I move to the next item\n    Then the announcement should contain "button"\n`;
    const html = toHtml(await runSuite(parseFeature(f, "x"), { suiteName: "x<y", config, driver: d }));
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('<html lang="en">');
  });
});

describe("resolvePage", () => {
  it("resolves aliases, paths and absolute URLs", () => {
    expect(resolvePage("sign-in", config)).toBe("http://localhost:4173/signin.html");
    expect(resolvePage("Sign In", config)).toBe("http://localhost:4173/signin.html");
    expect(resolvePage("/x.html", config)).toBe("http://localhost:4173/x.html");
    expect(resolvePage("https://a.test/", config)).toBe("https://a.test/");
    expect(() => resolvePage("unknown", config)).toThrow(/Unknown page/);
  });
});
