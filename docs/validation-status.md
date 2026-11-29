# Implementation plan and validation status

## Phases

| # | Phase | Status | Evidence |
|---|---|---|---|
| 1 | macOS preflight | Done; **run on a real Mac** (macOS 15.7.4, arm64): correctly reports AppleScript control disabled | `vo-preflight` |
| 2 | AppleScript automation package | Done, unit-tested with mocked osascript | `packages/macos-automation/tests` |
| 3 | MCP tools (25) | Done, strict input/output schemas | `apps/voiceover-mcp-server/src/tools` |
| 4 | Local MCP integration test | Done: SDK client ↔ Streamable HTTP ↔ tools ↔ real controllers ↔ **simulated osascript** | `tests/integration.test.ts` |
| 5 | Remote transport + auth | Done: token + OAuth (JWT/JWKS, RFC 9728), rate limits, Host/Origin guards, ownership | `tests/security.test.ts`, `tests/oauthHttp.test.ts` |
| 6 | Agent skill | Done; ZIP packaging | `skills/voiceover-testing`, `scripts/package-skill.mjs` |
| 7 | Gherkin execution | Done (MCP + local drivers) | `packages/gherkin-runner`, `tests/gherkinPipeline.test.ts` |
| 8 | Reporting | JSON + HTML | `src/report` |
| 9 | CI/CD | Repo CI + example workflows (remote + self-hosted) | `.github/workflows`, `examples/ci-workflow` |
| 10 | Docs + release packaging | Done | `docs/`, `release.yml` |

## What is verified, and how

| Layer | Mocked tests | Real macOS |
|---|---|---|
| Preflight (OS, VM, GUI session, SIP, VoiceOver/Safari presence, AppleScript-control flags) | yes | **verified** |
| MCP client ↔ server, auth, sessions | yes (real HTTP, real SDK) | n/a (platform-independent) |
| Server boots on macOS with real osascript backend; real MCP client over HTTP; token auth (401 without token); honest `VOICEOVER_NOT_RUNNING` / `SAFARI_NOT_RUNNING` | yes | **verified** (local loopback, 2026-11-29) |
| Server → AppleScript (script generation, error mapping) | yes | partially (Safari `is running` probe executed for real) |
| AppleScript → VoiceOver (`last phrase`, `move`, `perform action`, commander) | n/a | **pending**: needs AppleScript control enabled |
| VoiceOver → Safari (web area detection, find by text, VO-Cmd-H keystrokes) | n/a | **pending** |
| Remote client from another machine over HTTPS | n/a | **pending**: needs a deployed worker + tunnel |

Until the pending rows are run (`VO_REAL_MACOS=1 pnpm test:macos`, `scripts/e2e-local.sh`), treat real-VoiceOver behaviour as **unvalidated**. In particular:
- the commander command names `find next button|field|landmark` come from VoiceOver's English command list and need confirming;
- the web-area marker (`HTML content` / `web content`) may differ by macOS version;
- expected role wording in the sample features ("edit text", "secure") must be confirmed.

## Known limitations (by design / platform)

- One active session per desktop (VoiceOver is a single global screen reader).
- VoiceOver has no AppleScript API for full speech history, rotor, speech rate/voice/verbosity, or page-load state. The tools report these limitations instead of simulating them.
- Live-region announcements are visible only if they're VoiceOver's last phrase when read.
- Heading/link/form-control/list/table/graphic navigation uses VO keystrokes via System Events (Accessibility permission required).
- English-language VoiceOver assumed for marker detection and examples.
