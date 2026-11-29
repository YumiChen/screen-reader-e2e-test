# Installation and macOS provisioning

The server runs **on a Mac** (physical, or a cloud Mac with a GUI session). Developers install nothing but the skill and an MCP client entry.

## 1. Requirements

| Requirement | Why | How it's satisfied |
|---|---|---|
| macOS 13+ (tested on 15.7) | VoiceOver + its AppleScript dictionary | host |
| Logged-in, unlocked **Aqua** session for the worker user | VoiceOver and Apple events need the GUI session | host (auto-login, or keep a session open over Screen Sharing) |
| Node.js 20+ | runtime | `bootstrap.sh` (Homebrew) |
| "Allow VoiceOver to be controlled with AppleScript" | otherwise VoiceOver rejects every Apple event | **interactive**: VoiceOver Utility, admin auth |
| Accessibility (TCC) for the server process | System Events keystrokes for heading/link/form-control navigation, permission probe | **interactive** or MDM PPPC |
| Automation (TCC) → VoiceOver, Safari, System Events | sending Apple events | **interactive** consent prompt, or MDM PPPC `AppleEvents` |
| SIP **enabled** | security | not touched |

## 2. Permissions: what can be automated and what can't

| Permission | Interactive approval | MDM (PPPC profile, user-approved MDM) | Not supported here |
|---|---|---|---|
| VoiceOver AppleScript control | VoiceOver Utility > General checkbox | No documented payload | Writing `/private/var/db/Accessibility/.VoiceOverAppleScriptEnabled` (needs SIP off) |
| Accessibility | System Settings > Privacy & Security > Accessibility | `Accessibility` service, `Allowed=true`, for the signed node binary / runner app (code requirement) | Editing `TCC.db` |
| Automation (Apple events) | "X wants to control Y" dialog → Allow | `AppleEvents` service with `AEReceiverIdentifier` = `com.apple.VoiceOver`, `com.apple.Safari`, `com.apple.systemevents` | Editing `TCC.db` |
| GUI session | log in at console / Screen Sharing | Auto-login via MDM where FileVault policy allows | |

**Which process gets the permission.** TCC attributes requests to the *responsible* app. With Terminal it's Terminal.app. Under the LaunchAgent it's the `node` binary at the path `install.sh` writes into the plist. If you upgrade Node to a new path, you'll need to approve it again.

The bootstrap and preflight fail with these remediations rather than trying to bypass TCC.

## 3. Local development setup (your own Mac)

```bash
git clone <repo> && cd voiceover-testing-platform
corepack enable && pnpm install && pnpm build
pnpm test                                   # mocked tests, run anywhere
node packages/macos-automation/dist/cli/preflight.js --no-probe   # no consent dialogs
node packages/macos-automation/dist/cli/preflight.js              # probes, may prompt
```

Run the server locally without auth (loopback only):

```bash
MCP_AUTH_MODE=none node apps/voiceover-mcp-server/dist/index.js
claude mcp add --transport http voiceover-local http://127.0.0.1:3000/mcp
```

Full real end-to-end (VoiceOver will speak): `scripts/e2e-local.sh`. Real-Mac unit tests: `VO_REAL_MACOS=1 pnpm --filter @voiceover-testing/macos-automation test:macos` (sample app must be running: `node apps/sample-web-app/serve.mjs`).

## 4. Worker installation

```bash
deployment/macos/bootstrap.sh     # deps, build, config template + token, opens the settings panes, preflight
deployment/macos/install.sh       # per-user LaunchAgent (LimitLoadToSessionType=Aqua)
curl -s http://127.0.0.1:3000/healthz
```

Config lives in `~/.config/voiceover-mcp/server.env` (mode 600). See `apps/voiceover-mcp-server/.env.example`. Logs go to `~/Library/Logs/voiceover-mcp/`.

### VoiceOver configuration for stable tests

- VoiceOver Utility > Verbosity: pick a level and keep it fixed. Expectations depend on it.
- Turn off "Speak hints" if hints make phrases unstable, or raise the session's `stableMs`.
- Keep the voice language the same across workers (English wording is assumed in examples).
- Turn on Focus / Do Not Disturb so notifications don't become the "last phrase".
- Optional: VoiceOver Utility > General > turn off the welcome dialog.

## 5. Install the skill and connect a client

See [remote-access.md](remote-access.md) and [skills/voiceover-testing/README.md](../skills/voiceover-testing/README.md).
