# Security

## Threat model

A VoiceOver worker drives a real desktop session. Anyone who can call it can open URLs in Safari and move focus on that Mac. Treat it like a remote-control endpoint.

| Control | Implementation |
|---|---|
| Transport | HTTPS via proxy/tunnel, or native TLS (`TLS_CERT_FILE`/`TLS_KEY_FILE`). Server binds loopback by default and warns on plain HTTP over non-loopback addresses |
| Authentication | Bearer tokens (≥32 chars, stored as SHA-256, constant-time compare, per-client IDs) or OAuth 2.1 JWT validation with audience binding. `none` only on loopback |
| Authorisation | Sessions (both MCP transport sessions and VoiceOver test sessions) belong to the authenticated principal. Others get `404` / `SESSION_NOT_FOUND`. OAuth scopes enforced |
| No arbitrary execution | No shell/osascript tool. Every tool maps to a fixed AppleScript template. Strings are escaped (`escapeAppleScriptString`, control characters rejected), keywords allow-listed, commander commands and keystrokes allow-listed. Process spawning is limited to absolute paths with per-binary argument validators (`SafeExec`), e.g. `defaults` is read-only |
| Input validation | Strict Zod schemas (unknown keys rejected), URL scheme http/https only, no embedded credentials, optional `ALLOWED_URL_HOSTS` |
| DNS rebinding / CSRF | Host allow-list (`MCP_ALLOWED_HOSTS`, automatic on loopback), Origin allow-list (browser origins rejected unless listed) |
| Abuse | Per-principal token-bucket rate limit, per-IP auth-failure throttle, body limit 256 KB, per-client MCP session cap with LRU eviction, idle expiry |
| Resource exhaustion | Command timeouts (AppleScript `with timeout` + process kill), session queue length + timeout, history cap |
| Audit | JSON audit events for tool calls (principal, tool, session, outcome, duration), auth failures, rate limiting, session lifecycle. Optional `AUDIT_LOG_FILE` (mode 600). Secrets redacted from logs |
| Safe errors | Clients get `{code, message, remediation}`; stderr and stacks stay in server logs |
| macOS integrity | SIP stays on. TCC is never edited. Permissions are granted interactively or with MDM |

## Operational guidance

- Use a **dedicated macOS user and machine** for the worker. No personal data, no other credentials in the GUI session. Safari may store cookies from sites under test; reset with a fresh user if needed.
- Give each consumer (each CI repo, each developer) its own token via `MCP_API_TOKENS`. Rotate by editing `server.env` and restarting the LaunchAgent.
- Set `ALLOWED_URL_HOSTS` to your app domains so the worker can't be used to browse internal networks.
- Never commit `server.env`. `.gitignore` excludes `.env*`. The skill contains no credentials by design.
- Keep the Mac patched. Updates can change VoiceOver wording, so re-baseline expectations after macOS upgrades.
