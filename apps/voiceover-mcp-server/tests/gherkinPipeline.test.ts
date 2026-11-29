// MOCKED macOS. Real: Gherkin runner -> McpDriver -> HTTP + bearer auth -> MCP tools -> controllers -> (fake osascript).
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { McpDriver, RunnerConfigSchema, parseFeature, runSuite, toHtml } from "@voiceover-testing/gherkin-runner";
import { loadConfig } from "../src/config.js";
import { buildApp } from "../src/index.js";
import { createLogger } from "../src/utils/logger.js";
import { createFakeMac } from "./fakeMac.js";

describe("Gherkin over remote MCP", () => {
  it("runs a feature end to end and produces a report", async () => {
    const token = "k".repeat(48);
    const built = buildApp(loadConfig({ MCP_API_TOKEN: token, LOG_LEVEL: "error" }), { backend: createFakeMac().backend, logger: createLogger("error") });
    const server = createServer(built.http.app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    try {
      const feature = parseFeature(
        `Feature: Sign-in
  Scenario: Email field
    Given VoiceOver is running
    And I am on the sign-in page
    When I navigate to the "Email address" field
    Then the announcement should contain "Email address"
    And the announcement should contain "edit text"
  Scenario: Heading
    Given I am on the sign-in page
    When I move to the next heading
    Then the announcement should match /heading level 1/
`,
        "sign-in.feature",
      );
      const config = RunnerConfigSchema.parse({ baseUrl: "http://localhost:4173", pages: { "sign-in": "/signin.html" }, moveToWebContent: false });
      const report = await runSuite(feature, { suiteName: "sign-in", config, driver: new McpDriver({ url, token }) });
      expect(report.error).toBeUndefined();
      expect(report.scenarios.map((s) => s.status)).toEqual(["passed", "passed"]);
      expect(report.status).toBe("passed");
      expect(report.environment).toMatchObject({ driver: "mcp", voiceOverVersion: "10", osVersion: "15.7.4" });
      expect(toHtml(report)).toContain("Email address");

      const bad = await runSuite(feature, { suiteName: "sign-in", config, driver: new McpDriver({ url, token: "wrong".repeat(10) }) });
      expect(bad.status).toBe("error");
      expect(bad.scenarios.every((s) => s.status === "error")).toBe(true);
    } finally {
      await built.http.close();
      await built.sessions.shutdown();
      server.close();
    }
  });
});
