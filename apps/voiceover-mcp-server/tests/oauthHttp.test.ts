// MOCKED macOS. Verifies OAuth-mode HTTP behaviour: protected resource metadata + WWW-Authenticate.
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { buildApp } from "../src/index.js";
import { createLogger } from "../src/utils/logger.js";
import { createFakeMac } from "./fakeMac.js";

describe("oauth mode", () => {
  it("publishes RFC 9728 metadata and points clients to it on 401", async () => {
    const config = loadConfig({ MCP_AUTH_MODE: "oauth", OAUTH_ISSUER: "https://auth.example.com/", MCP_PUBLIC_URL: "https://voiceover.example.com", OAUTH_JWKS_URL: "https://auth.example.com/jwks", LOG_LEVEL: "error" });
    const built = buildApp(config, { backend: createFakeMac().backend, logger: createLogger("error") });
    const server = createServer(built.http.app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const meta = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
      expect(meta).toMatchObject({ resource: "https://voiceover.example.com/mcp", authorization_servers: ["https://auth.example.com/"], scopes_supported: ["voiceover:use"] });
      const res = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toContain('resource_metadata="https://voiceover.example.com/.well-known/oauth-protected-resource/mcp"');
    } finally {
      await built.http.close();
      server.close();
    }
  });

  it("throttles repeated auth failures per IP", async () => {
    const config = loadConfig({ MCP_API_TOKEN: "z".repeat(40), AUTH_FAILURE_LIMIT_PER_MINUTE: "3", LOG_LEVEL: "error" });
    const built = buildApp(config, { backend: createFakeMac().backend, logger: createLogger("error") });
    const server = createServer(built.http.app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await fetch(url, { method: "POST", headers: { authorization: "Bearer wrong" }, body: "{}" })).status);
      expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
      expect(codes[4]).toBe(429);
    } finally {
      await built.http.close();
      server.close();
    }
  });
});
