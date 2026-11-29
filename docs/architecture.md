# Architecture

## Goals

- Real macOS VoiceOver, driven remotely by coding agents (MCP) and by CI.
- Announcements come **only** from VoiceOver itself (`last phrase` / `text under cursor`
  over VoiceOver's AppleScript interface). Nothing is synthesised from the DOM.
- Unsupported operations are reported as unsupported, never simulated.

## Components

```mermaid
flowchart LR
  subgraph Dev["Developer machine / CI runner (any OS)"]
    A[Coding agent<br/>Claude Code / Codex] -->|loads| S[voiceover-testing skill]
    A -->|MCP over HTTPS<br/>Bearer / OAuth| P
    CI[GitHub Actions job<br/>vo-gherkin --driver mcp] -->|MCP over HTTPS| P
  end
  subgraph Mac["macOS worker (logged-in Aqua session)"]
    P[Reverse proxy / tunnel<br/>TLS termination] --> M[voiceover-mcp-server<br/>Streamable HTTP /mcp]
    M --> SM[Session scheduler<br/>exclusive desktop lease<br/>command mutex]
    SM --> MA[macos-automation]
    MA -->|osascript, fixed templates| VO[VoiceOver.app]
    MA -->|osascript| SF[Safari]
    MA -->|System Events key codes<br/>whitelisted VO keystrokes| VO
    VO -.reads.-> SF
  end
```

| Package | Role | Runs on |
|---|---|---|
| `packages/macos-automation` | Allow-listed process execution, AppleScript templates, VoiceOver + Safari controllers, preflight | macOS only (unit tests anywhere, with mocks) |
| `packages/gherkin-runner` | Gherkin parsing, deterministic step library, JSON/HTML reports, `vo-gherkin` CLI. Drivers: `local` (macos-automation) or `mcp` (remote server) | Anywhere (local driver: macOS) |
| `apps/voiceover-mcp-server` | Streamable HTTP MCP server, auth, rate limiting, audit log, session scheduler, MCP tools | macOS worker |
| `apps/sample-web-app` | Static demo app (accessible + deliberately broken controls) and feature files | Anywhere |
| `skills/voiceover-testing` | Portable Agent Skill (no credentials, no hostnames) | Agent host |

## Request path

```mermaid
sequenceDiagram
  participant C as MCP client
  participant H as HTTP layer
  participant T as Tool handler
  participant S as SessionManager
  participant V as VoiceOverController
  C->>H: POST /mcp (Authorization: Bearer …)
  H->>H: authenticate → principal, rate limit, bind MCP session to principal
  H->>T: tools/call voiceover_move_next {sessionId}
  T->>S: run(sessionId, principal, fn)
  S->>S: ownership check, desktop mutex, idle-timer touch
  S->>V: move("right") then captureAnnouncement()
  V->>V: osascript: tell vo cursor to move right
  V->>V: poll `content of last phrase` until stable
  V-->>T: {announcement, changed, source}
  T-->>C: structuredContent {success, sessionId, action, announcement, timestamp}
```

## VoiceOver AppleScript interface (verified on macOS 15.7, `VoiceOver.sdef`)

What the dictionary actually exposes:

| Capability | AppleScript | Used by |
|---|---|---|
| Last spoken phrase | `content of last phrase` | all announcement capture |
| Text of item under VO cursor | `text under cursor of vo cursor` | `voiceover_read_current_element` |
| Move VO cursor | `tell vo cursor to move up/down/left/right` | `move_next` (= right), `move_previous` (= left) |
| Jump | `move to first item` / `last item` | `move_first` / `move_last` |
| Interact | `move into item` / `move out of item` | `interact` / `stop_interacting` |
| Activate (VO-Space) | `tell vo cursor to perform action` | `activate` |
| Commander | `tell commander to perform command "<english name>"` | `find_element` (button, field, landmark, …) |
| Caption / Braille panels | `enabled of caption window` | settings |
| Quit | `quit` | `voiceover_stop` |

**Not exposed** through AppleScript (and how we handle it):

| Gap | Handling |
|---|---|
| Starting VoiceOver | Launch `/System/Library/CoreServices/VoiceOver.app/Contents/MacOS/VoiceOverStarter` (Apple-shipped binary). |
| Heading / link / list / table navigation | No commander command exists. Sent as whitelisted VO keystrokes (e.g. VO-Cmd-H) through System Events `key code`. Needs Accessibility permission. Reported as `method: "keystroke"`. |
| A history of everything spoken | No API. History = the phrases **this server captured** after each action, labelled as such. |
| Speech rate, verbosity, voice | No AppleScript setter. Read-only from `com.apple.VoiceOver4/default` when present; set returns `UNSUPPORTED`. |
| "Is the page loaded?" in Safari | No property without "Allow JavaScript from Apple Events". We poll URL + title until they stop changing, then report that we waited, not that the page finished loading. |
| Knowing whether `last phrase` is new | No sequence number. We compare before/after and report `changed: false` when identical. |
| Enabling AppleScript control | Only through VoiceOver Utility (interactive, admin auth) or with SIP disabled. We use VoiceOver Utility only. |

## Session model and concurrency

- One macOS desktop = one **worker**. A worker has one desktop lease (`MAX_CONCURRENT_SESSIONS`, default 1, hard-capped at 1 per desktop in v1).
- `voiceover_create_session` gets the lease or waits in a FIFO queue (`SESSION_QUEUE_TIMEOUT_MS`). If it doesn't get the lease, it returns `DESKTOP_BUSY`.
- Every command runs under a per-desktop mutex, so two requests never interleave AppleScript.
- Sessions belong to the authenticated principal. Other principals get `SESSION_NOT_FOUND`, so they can't tell whether a session exists.
- Sessions expire after `SESSION_IDLE_TIMEOUT_MS`. Cleanup stops VoiceOver if the session started it, and frees the lease.

### Scaling later

```mermaid
flowchart LR
  C[Clients] --> G[Gateway / router<br/>auth, worker registry]
  G --> W1[Mac worker 1<br/>voiceover-mcp-server]
  G --> W2[Mac worker 2]
  G --> W3[Mac worker N]
```

`SessionManager` sits behind a small interface (`acquire`, `release`, `run`). A gateway can route `create_session` to any free worker and pin later calls by session ID. The worker code stays the same.

## Security boundaries

- Clients can't run arbitrary commands. Each MCP tool maps to a fixed AppleScript template. Strings go through `escapeAppleScriptString`. Enumerations (directions, commander commands, keystrokes) are allow-lists.
- Process execution goes through `SafeExec`, which accepts a fixed set of absolute binary paths only.
- See [security.md](security.md).
