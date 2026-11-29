import { describe, expect, it } from "vitest";
import { SignJWT, exportJWK, generateKeyPair, createLocalJWKSet } from "jose";
import { loadConfig } from "../src/config.js";
import { JwtAccessTokenVerifier } from "../src/security/oauth.js";
import { RateLimiter } from "../src/security/rateLimit.js";
import { StaticTokenVerifier, parseTokenConfig } from "../src/security/tokens.js";
import { createLogger } from "../src/utils/logger.js";

const T = "t".repeat(40);

describe("config", () => {
  it("refuses auth=none on a public interface", () => {
    expect(() => loadConfig({ MCP_HOST: "0.0.0.0", MCP_AUTH_MODE: "none" })).toThrow(/loopback/);
  });
  it("requires a token in token mode", () => {
    expect(() => loadConfig({ MCP_AUTH_MODE: "token" })).toThrow(/MCP_API_TOKEN/);
  });
  it("requires issuer and public URL in oauth mode", () => {
    expect(() => loadConfig({ MCP_AUTH_MODE: "oauth" })).toThrow(/OAUTH_ISSUER/);
  });
  it("applies documented defaults", () => {
    const c = loadConfig({ MCP_API_TOKEN: T });
    expect(c).toMatchObject({ MCP_PORT: 3000, MCP_BASE_PATH: "/mcp", MAX_CONCURRENT_SESSIONS: 1, COMMAND_TIMEOUT_MS: 15000, MCP_HOST: "127.0.0.1" });
  });
});

describe("static tokens", () => {
  it("rejects short tokens and malformed entries", () => {
    expect(() => parseTokenConfig("short")).toThrow(/shorter/);
    expect(() => parseTokenConfig(undefined, "nocolon")).toThrow();
    expect(() => parseTokenConfig(undefined, `a:${T},a:${T}x`)).toThrow(/Duplicate/);
  });
  it("verifies and maps to a principal; never echoes the token", async () => {
    const v = new StaticTokenVerifier(parseTokenConfig(undefined, `ci:${T}`));
    const info = await v.verifyAccessToken(T);
    expect(info).toMatchObject({ clientId: "ci", extra: { principal: "token:ci" } });
    expect(info.token).not.toBe(T);
    await expect(v.verifyAccessToken("nope")).rejects.toThrow(/Invalid/);
  });
});

describe("JWT access tokens (OAuth resource server)", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const keySet = createLocalJWKSet({ keys: [jwk] });
  const issuer = "https://auth.example.com/";
  const audience = "https://voiceover.example.com/mcp";
  const v = new JwtAccessTokenVerifier({ issuer, audience, keySet });
  const sign = (claims: Record<string, unknown>, aud = audience, exp = "5m") =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(issuer).setAudience(aud).setSubject("user-1").setIssuedAt().setExpirationTime(exp).sign(privateKey);

  it("accepts a valid token and parses scopes", async () => {
    const info = await v.verifyAccessToken(await sign({ scope: "voiceover:use other", client_id: "claude-code" }));
    expect(info).toMatchObject({ clientId: "claude-code", scopes: ["voiceover:use", "other"], extra: { principal: "oauth:user-1" } });
  });
  it("rejects tokens for another audience (no token passthrough)", async () => {
    await expect(v.verifyAccessToken(await sign({}, "https://other.example.com"))).rejects.toThrow();
  });
  it("rejects expired tokens", async () => {
    await expect(v.verifyAccessToken(await sign({}, audience, "-10m"))).rejects.toThrow();
  });
});

describe("RateLimiter", () => {
  it("refills over time", () => {
    let t = 0;
    const r = new RateLimiter(2, () => t);
    expect(r.take("k")).toBe(true);
    expect(r.take("k")).toBe(true);
    expect(r.take("k")).toBe(false);
    expect(r.peek("k")).toBe(false);
    t += 30_000;
    expect(r.take("k")).toBe(true);
  });
});

describe("logger", () => {
  it("redacts secrets", () => {
    const lines: string[] = [];
    createLogger("info", {}, (l) => lines.push(l)).info("x", { authorization: "Bearer abc", nested: { token: "t" } });
    expect(lines[0]).not.toContain("abc");
    expect(lines[0]).toContain("[REDACTED]");
  });
});
