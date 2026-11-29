import { createHash, timingSafeEqual } from "node:crypto";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

export const MIN_TOKEN_LENGTH = 32;

interface Entry {
  clientId: string;
  digest: Buffer;
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();

/** Parse MCP_API_TOKEN / MCP_API_TOKENS ("client:token,client2:token2"). */
export function parseTokenConfig(single?: string, multi?: string): { clientId: string; token: string }[] {
  const out: { clientId: string; token: string }[] = [];
  if (single) out.push({ clientId: "default", token: single.trim() });
  if (multi) {
    for (const part of multi.split(",").map((s) => s.trim()).filter(Boolean)) {
      const idx = part.indexOf(":");
      if (idx <= 0) throw new Error("MCP_API_TOKENS entries must look like clientId:token");
      const clientId = part.slice(0, idx);
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(clientId)) throw new Error(`Invalid client id in MCP_API_TOKENS: ${clientId}`);
      out.push({ clientId, token: part.slice(idx + 1) });
    }
  }
  for (const t of out) {
    if (t.token.length < MIN_TOKEN_LENGTH) {
      throw new Error(`API token for client "${t.clientId}" is shorter than ${MIN_TOKEN_LENGTH} characters. Generate one with: openssl rand -hex 32`);
    }
  }
  const ids = new Set(out.map((t) => t.clientId));
  if (ids.size !== out.length) throw new Error("Duplicate client ids in API token configuration");
  return out;
}

/**
 * Static bearer tokens for simple deployments. Tokens are kept only as SHA-256
 * digests and compared in constant time.
 */
export class StaticTokenVerifier implements OAuthTokenVerifier {
  private readonly entries: Entry[];
  constructor(tokens: { clientId: string; token: string }[], private readonly ttlSeconds = 3600) {
    if (tokens.length === 0) throw new Error("At least one API token is required");
    this.entries = tokens.map((t) => ({ clientId: t.clientId, digest: sha256(t.token) }));
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const d = sha256(token);
    let match: Entry | undefined;
    // Compare against every entry so timing doesn't reveal which one matched.
    for (const e of this.entries) if (timingSafeEqual(e.digest, d)) match = e;
    if (!match) throw new InvalidTokenError("Invalid access token");
    return {
      token: "[static]",
      clientId: match.clientId,
      scopes: ["voiceover:use"],
      expiresAt: Math.floor(Date.now() / 1000) + this.ttlSeconds,
      extra: { principal: `token:${match.clientId}` },
    };
  }
}
