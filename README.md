# VoiceOver Testing Platform

Remote, real **macOS VoiceOver** automation for AI coding agents and CI.

- **`apps/voiceover-mcp-server`**: Streamable HTTP MCP server on a Mac. Drives VoiceOver + Safari through VoiceOver's AppleScript interface and returns VoiceOver's actual announcements.
- **`skills/voiceover-testing`**: portable Agent Skill (Claude Code, Codex, …) that teaches agents to plan, run and report screen-reader tests. No credentials, no hostnames.
- **`packages/gherkin-runner`** (`vo-gherkin`): deterministic Gherkin runner with JSON + HTML reports, for CI.
- **`packages/macos-automation`**: allow-listed AppleScript execution, VoiceOver/Safari controllers, `vo-preflight`.
- **`apps/sample-web-app`**: demo pages (sign-in, validation, dialog, live region, deliberately broken controls) + features.

```mermaid
flowchart LR
  Agent[Claude Code / Codex + skill] -- MCP over HTTPS --> Server
  CI[GitHub Actions + vo-gherkin] -- MCP over HTTPS --> Server
  Server[voiceover-mcp-server on a Mac] --> VO[VoiceOver] --> Safari
```

## Quick start

**Worker (a Mac with a logged-in GUI session):**
```bash
deployment/macos/bootstrap.sh    # build, token, open settings panes, preflight
deployment/macos/install.sh      # LaunchAgent
# expose https://voiceover.example.com via Cloudflare Tunnel / Caddy (docs/remote-access.md)
```

**Developer:**
```bash
claude mcp add --transport http voiceover https://voiceover.example.com/mcp \
  --header "Authorization: Bearer $VOICEOVER_MCP_TOKEN"
unzip voiceover-testing-skill-0.1.0.zip -d ~/.claude/skills/
# then ask: "Use voiceover-testing to check the sign-in page at https://staging.example.com/signin"
```

**CI:** copy `examples/ci-workflow/voiceover-remote.yml`.

## Principles

- Announcements come only from VoiceOver (`last phrase` / `text under cursor`), never from the DOM.
- If VoiceOver's scripting interface can't do something, the result says so. A missing announcement is never a pass.
- No arbitrary shell/AppleScript, no SIP changes, no TCC bypass.

## Develop

```bash
corepack enable && pnpm install && pnpm build && pnpm test   # mocked; any OS
VO_REAL_MACOS=1 pnpm test:macos                               # real VoiceOver on a prepared Mac
scripts/e2e-local.sh                                           # full real E2E with the sample app
```

## Docs

[Architecture](docs/architecture.md) · [Installation & permissions](docs/installation.md) · [Remote access & OAuth](docs/remote-access.md) · [Security](docs/security.md) · [Cloud, CI & scaling](docs/cloud-deployment.md) · [Troubleshooting](docs/troubleshooting.md) · [Validation status](docs/validation-status.md)
