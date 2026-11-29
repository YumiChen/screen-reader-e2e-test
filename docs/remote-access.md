# Remote access

```mermaid
flowchart LR
  C[MCP client] -- HTTPS :443 --> P[Caddy / Cloudflare Tunnel / Tailscale]
  P -- http 127.0.0.1:3000 --> S[voiceover-mcp-server]
```

The server listens on **127.0.0.1** by default. Publish it only through an HTTPS terminator, and always with authentication (the server refuses `MCP_AUTH_MODE=none` on non-loopback addresses).

## Options

**Cloudflare Tunnel** (no inbound ports):
```bash
cloudflared tunnel create voiceover
cloudflared tunnel route dns voiceover voiceover.example.com
# ~/.cloudflared/config.yml
#   ingress:
#     - hostname: voiceover.example.com
#       service: http://127.0.0.1:3000
#     - service: http_status:404
cloudflared tunnel run voiceover
```
You can add Cloudflare Access (service tokens) on top as a second layer.

**Caddy** (public IP, automatic certificates):
```
voiceover.example.com {
  reverse_proxy 127.0.0.1:3000 {
    flush_interval -1          # don't buffer SSE streams
  }
}
```

**Tailscale** (private network only): `tailscale serve --https=443 http://127.0.0.1:3000`.

Set in `server.env`:
```env
MCP_PUBLIC_URL=https://voiceover.example.com
MCP_ALLOWED_HOSTS=voiceover.example.com,127.0.0.1,localhost
TRUST_PROXY=loopback
```

## Client configuration

| Client | Configuration |
|---|---|
| Claude Code | `claude mcp add --transport http voiceover https://voiceover.example.com/mcp --header "Authorization: Bearer $VOICEOVER_MCP_TOKEN"`, or `.mcp.json` (see `examples/mcp-client-config/claude-code.mcp.json`) |
| Codex | `~/.codex/config.toml` → `[mcp_servers.voiceover] url = "…/mcp"`, `bearer_token_env_var = "VOICEOVER_MCP_TOKEN"` |
| CI / scripts | `VOICEOVER_MCP_URL` + `VOICEOVER_MCP_TOKEN` for `vo-gherkin --driver mcp` |

## Verify connectivity

```bash
curl -s https://voiceover.example.com/healthz          # {"status":"ok",...}, no auth
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://voiceover.example.com/mcp   # 401 expected
VOICEOVER_MCP_URL=… VOICEOVER_MCP_TOKEN=… node examples/mcp-client-config/check-connection.mjs
```
Or ask the agent to call `voiceover_health_check`.

## OAuth 2.1 (multi-user)

Set `MCP_AUTH_MODE=oauth`, `OAUTH_ISSUER`, optionally `OAUTH_JWKS_URL` / `OAUTH_AUDIENCE` (default: `<MCP_PUBLIC_URL>/mcp`), and `OAUTH_REQUIRED_SCOPES` (default `voiceover:use`). The server acts as an OAuth **resource server**, per the MCP authorization spec:
- it publishes RFC 9728 metadata at `/.well-known/oauth-protected-resource/mcp`;
- it returns `401` with `WWW-Authenticate: Bearer resource_metadata="…"` so clients can discover the authorization server;
- it validates JWT signature (JWKS), `iss`, `aud` = this server's URL (tokens issued for other resources are rejected), `exp`, and scopes.

Use any OIDC provider that issues JWT access tokens with a configurable audience (Auth0, Okta, Entra ID, Keycloak). Clients that support MCP OAuth (Claude Code, `codex mcp login`) do the browser flow themselves.
