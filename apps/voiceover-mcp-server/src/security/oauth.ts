import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

export interface JwtVerifierOptions {
  issuer: string;
  /** Expected `aud`; per the MCP auth spec this is the server's canonical resource URL. */
  audience: string;
  jwksUrl?: string;
  /** For tests: supply the key resolver directly. */
  keySet?: JWTVerifyGetKey;
  clockToleranceSec?: number;
}

/**
 * OAuth 2.1 resource-server token validation. The MCP server does not issue
 * tokens. An external authorisation server (Auth0, Entra ID, Okta, Keycloak…)
 * issues JWT access tokens with this server's URL as the audience.
 */
export class JwtAccessTokenVerifier implements OAuthTokenVerifier {
  private readonly keys: JWTVerifyGetKey;
  constructor(private readonly opts: JwtVerifierOptions) {
    if (opts.keySet) this.keys = opts.keySet;
    else {
      const jwks = opts.jwksUrl ?? new URL(".well-known/jwks.json", opts.issuer.endsWith("/") ? opts.issuer : opts.issuer + "/").href;
      this.keys = createRemoteJWKSet(new URL(jwks));
    }
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.keys, {
        issuer: this.opts.issuer,
        audience: this.opts.audience,
        clockTolerance: this.opts.clockToleranceSec ?? 30,
        algorithms: ["RS256", "PS256", "ES256", "EdDSA"],
      }));
    } catch {
      throw new InvalidTokenError("Invalid or expired access token");
    }
    if (!payload.sub || typeof payload.exp !== "number") throw new InvalidTokenError("Token is missing sub or exp");
    const scopeClaim = (payload["scope"] ?? payload["scp"]) as unknown;
    const scopes = Array.isArray(scopeClaim) ? scopeClaim.map(String) : typeof scopeClaim === "string" ? scopeClaim.split(" ").filter(Boolean) : [];
    const clientId = String(payload["client_id"] ?? payload["azp"] ?? payload.sub);
    return {
      token: "[jwt]",
      clientId,
      scopes,
      expiresAt: payload.exp,
      resource: new URL(this.opts.audience),
      extra: { principal: `oauth:${payload.sub}` },
    };
  }
}
