# @voiceover-testing/mcp-server

Remote MCP server (Streamable HTTP, `POST/GET/DELETE /mcp`) that controls real VoiceOver and Safari on macOS.

```bash
npm i -g @voiceover-testing/mcp-server     # on the Mac worker
MCP_API_TOKEN=$(openssl rand -hex 32) voiceover-mcp-server
```

- Config: environment variables, see [.env.example](.env.example).
- Endpoints: `/mcp` (authenticated), `/healthz` (liveness only), `/.well-known/oauth-protected-resource/mcp` (OAuth mode).
- Tools: see [skills/voiceover-testing/references/mcp-tools.md](../../skills/voiceover-testing/references/mcp-tools.md).
- Deployment: [docs/installation.md](../../docs/installation.md), [docs/remote-access.md](../../docs/remote-access.md).

Tests: `pnpm test` runs mocked tests, labelled `MOCKED` at the top of each file. The macOS boundary is simulated in `tests/fakeMac.ts`; its fixture phrases are not VoiceOver output.
