// MOCKED macOS (see fakeMac.ts). Real: MCP SDK client <-> Streamable HTTP server, auth, sessions, tools.
import type { AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadConfig } from "../src/config.js";
import { buildApp } from "../src/index.js";
import { createLogger } from "../src/utils/logger.js";
import { createFakeMac } from "./fakeMac.js";

const TOKEN_A = "a".repeat(40);
const TOKEN_B = "b".repeat(40);
let server: Server;
let baseUrl: URL;
let fake: ReturnType<typeof createFakeMac>;
let built: ReturnType<typeof buildApp>;

beforeAll(async () => {
  const config = loadConfig({
    MCP_AUTH_MODE: "token",
    MCP_API_TOKENS: `alice:${TOKEN_A},bob:${TOKEN_B}`,
    SESSION_QUEUE_TIMEOUT_MS: "0",
    RATE_LIMIT_PER_MINUTE: "1000",
    AUTH_FAILURE_LIMIT_PER_MINUTE: "5",
    LOG_LEVEL: "error",
  });
  fake = createFakeMac();
  built = buildApp(config, { backend: fake.backend, logger: createLogger("error") });
  server = createServer(built.http.app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
});

afterAll(async () => {
  await built.http.close();
  await built.sessions.shutdown();
  await new Promise((r) => server.close(r));
});

async function connect(token: string) {
  const client = new Client({ name: "test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(baseUrl, { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
  await client.connect(transport);
  return { client, transport };
}

type R = { success: boolean; sessionId: string | null; announcement: string | null; data?: Record<string, any>; error?: { code: string }; limitations?: string[]; method?: string };
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })).structuredContent as R;

describe("HTTP security", () => {
  it("serves unauthenticated liveness without environment details", async () => {
    const res = await fetch(new URL("/healthz", baseUrl));
    expect(await res.json()).toEqual({ status: "ok", service: "voiceover-mcp-server", version: "0.1.0" });
  });

  it("rejects requests without a token", async () => {
    const res = await fetch(baseUrl, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toMatch(/Bearer/);
  });

  it("rejects a wrong token", async () => {
    await expect(connect("x".repeat(40))).rejects.toThrow();
  });

  it("rejects disallowed Origin headers", async () => {
    const res = await fetch(baseUrl, { method: "POST", headers: { origin: "https://evil.example", authorization: `Bearer ${TOKEN_A}`, "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(403);
  });
});

describe("MCP tools end-to-end (mocked macOS)", () => {
  it("lists every required tool with input and output schemas", async () => {
    const { client } = await connect(TOKEN_A);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    for (const n of [
      "voiceover_health_check", "voiceover_create_session", "voiceover_close_session", "voiceover_get_session_status",
      "voiceover_start", "voiceover_stop", "voiceover_get_status", "voiceover_get_settings", "voiceover_set_settings",
      "voiceover_open_url", "voiceover_reload_page", "voiceover_get_current_url", "voiceover_get_page_title",
      "voiceover_move_next", "voiceover_move_previous", "voiceover_move_first", "voiceover_move_last",
      "voiceover_move_to_web_content", "voiceover_activate", "voiceover_interact", "voiceover_stop_interacting",
      "voiceover_get_current_announcement", "voiceover_get_announcement_history", "voiceover_find_element", "voiceover_read_current_element",
    ]) expect(names).toContain(n);
    for (const t of tools) expect(t.outputSchema).toBeDefined();
    expect(tools.some((t) => /shell|osascript|applescript/i.test(t.name))).toBe(false);
    await client.close();
  });

  it("runs a full session flow and enforces exclusivity and ownership", async () => {
    const alice = await connect(TOKEN_A);
    const bob = await connect(TOKEN_B);

    const health = await call(alice.client, "voiceover_health_check", { probePermissions: true });
    expect(health.success).toBe(true);
    expect(health.data!.checks.find((c: any) => c.id === "voiceover-applescript").status).toBe("pass");
    expect(health.data!.ready).toBe(true);

    const created = await call(alice.client, "voiceover_create_session", { name: "sign-in" });
    expect(created.success).toBe(true);
    const sessionId = created.sessionId!;

    // Exclusive desktop: Bob can't get a second session.
    const busy = await call(bob.client, "voiceover_create_session", { name: "other" });
    expect(busy).toMatchObject({ success: false, error: { code: "DESKTOP_BUSY" } });

    // Ownership: Bob can't use Alice's session.
    const stolen = await call(bob.client, "voiceover_move_next", { sessionId });
    expect(stolen).toMatchObject({ success: false, error: { code: "SESSION_NOT_FOUND" } });

    // Navigation before VoiceOver starts fails honestly.
    const early = await call(alice.client, "voiceover_move_next", { sessionId });
    expect(early).toMatchObject({ success: false, error: { code: "VOICEOVER_NOT_RUNNING" }, announcement: null });

    const started = await call(alice.client, "voiceover_start", { sessionId });
    expect(started.success).toBe(true);
    expect(started.data!.startedBySession).toBe(true);

    const opened = await call(alice.client, "voiceover_open_url", { sessionId, url: "http://localhost:4173/signin" });
    expect(opened.success).toBe(true);
    expect(opened.data!.page.loadDetection).toBe("url-and-title-stable");

    const next = await call(alice.client, "voiceover_move_next", { sessionId });
    expect(next).toMatchObject({ success: true, sessionId, action: "move_next", announcement: "Sign in, heading level 1", method: "applescript" });
    expect(typeof (next as any).timestamp).toBe("string");

    const found = await call(alice.client, "voiceover_find_element", { sessionId, by: "text", text: "password" });
    expect(found).toMatchObject({ success: true, announcement: "Password, secure edit text" });
    expect(found.data!.steps).toBe(2);

    const missing = await call(alice.client, "voiceover_find_element", { sessionId, by: "text", text: "Nonexistent", maxSteps: 5 });
    expect(missing).toMatchObject({ success: false, error: { code: "ELEMENT_NOT_FOUND" } });

    const heading = await call(alice.client, "voiceover_move_first", { sessionId });
    expect(heading.success).toBe(true);
    const h = await call(alice.client, "voiceover_find_element", { sessionId, by: "type", type: "heading" });
    expect(h).toMatchObject({ success: true, method: "keystroke", announcement: "Sign in, heading level 1" });
    expect(h.limitations!.join(" ")).toMatch(/System Events/);

    const read = await call(alice.client, "voiceover_read_current_element", { sessionId });
    expect(read.data!.textUnderCursor).toBe("Sign in, heading level 1");

    const hist = await call(alice.client, "voiceover_get_announcement_history", { sessionId });
    expect(hist.data!.total).toBeGreaterThanOrEqual(4);

    const title = await call(alice.client, "voiceover_get_page_title", { sessionId });
    expect(title.data!.title).toBe("Sign in – Demo");

    const badUrl = await call(alice.client, "voiceover_open_url", { sessionId, url: "file:///etc/passwd" });
    expect(badUrl).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });

    const status = await call(alice.client, "voiceover_get_session_status", { sessionId });
    expect(status.data!.state).toBe("active");

    const closed = await call(alice.client, "voiceover_close_session", { sessionId });
    expect(closed.success).toBe(true);
    // Session started VoiceOver, so cleanup quit it.
    expect(fake.state.voRunning).toBe(false);

    // Desktop is free again for Bob.
    const bobSession = await call(bob.client, "voiceover_create_session", { name: "bob" });
    expect(bobSession.success).toBe(true);
    await call(bob.client, "voiceover_close_session", { sessionId: bobSession.sessionId });

    await alice.client.close();
    await bob.client.close();
  });

  it("rejects unknown/extra arguments", async () => {
    const { client } = await connect(TOKEN_A);
    const r = await client.callTool({ name: "voiceover_create_session", arguments: { name: "x", sneaky: "rm -rf" } });
    expect(r.isError).toBe(true);
    await client.close();
  });

  it("reports AppleScript-disabled with remediation rather than simulating success", async () => {
    const { client } = await connect(TOKEN_A);
    fake.state.appleScriptEnabled = false;
    const s = await call(client, "voiceover_create_session", { name: "disabled" });
    const r = await call(client, "voiceover_start", { sessionId: s.sessionId });
    expect(r).toMatchObject({ success: false, error: { code: "VOICEOVER_APPLESCRIPT_DISABLED" } });
    fake.state.appleScriptEnabled = true;
    fake.state.voRunning = false;
    await call(client, "voiceover_close_session", { sessionId: s.sessionId });
    await client.close();
  });

  it("does not let one principal resume another principal's MCP session", async () => {
    const alice = await connect(TOKEN_A);
    const sid = alice.transport.sessionId!;
    const res = await fetch(baseUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN_B}`, "mcp-session-id": sid, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
    });
    expect(res.status).toBe(404);
    await alice.client.close();
  });
});
