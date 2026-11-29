# VoiceOver MCP tools

## Connecting

The skill contains no endpoint or credentials. Configure the remote server in your agent:

**Claude Code**
```bash
claude mcp add --transport http voiceover https://voiceover.example.com/mcp \
  --header "Authorization: Bearer ${VOICEOVER_MCP_TOKEN}"
```

**Codex** (`~/.codex/config.toml`)
```toml
[mcp_servers.voiceover]
url = "https://voiceover.example.com/mcp"
bearer_token_env_var = "VOICEOVER_MCP_TOKEN"
```

Verify: call `voiceover_health_check`, or run `curl https://voiceover.example.com/healthz`.

## Response envelope (every tool)

```json
{
  "success": true,
  "sessionId": "vo-…",
  "action": "move_next",
  "announcement": "Email address, required, edit text",
  "announcementDetail": { "text": "…", "changed": true, "source": "voiceover-last-phrase", "capturedAt": "…", "waitedMs": 412 },
  "method": "applescript | commander | keystroke | none",
  "timestamp": "2026-11-29T00:00:00.000Z",
  "data": { },
  "limitations": ["…"],
  "error": { "code": "VOICEOVER_NOT_RUNNING", "message": "…", "remediation": "…" }
}
```

- `announcement` is VoiceOver's text, or `null` (not captured, never a pass).
- `announcementDetail.changed=false`: VoiceOver's last phrase didn't change after the action.
- `method=keystroke`: sent as a VO key command because AppleScript has no equivalent.

## Tools

| Tool | Input | Purpose |
|---|---|---|
| `voiceover_health_check` | `probePermissions?` | Worker readiness: OS, GUI session, VoiceOver, AppleScript control, TCC, Safari. `data.ready`, `data.checks[]` |
| `voiceover_create_session` | `name`, `config?{settleTimeoutMs, stableMs, commandTimeoutMs, stopVoiceOverOnClose}` | Exclusive desktop lease. May wait, then `DESKTOP_BUSY` |
| `voiceover_close_session` | `sessionId` | Release; quits VoiceOver if this session started it |
| `voiceover_get_session_status` | `sessionId` | State, current action, last error, idle expiry |
| `voiceover_start` / `voiceover_stop` | `sessionId` | VoiceOver lifecycle |
| `voiceover_get_status` | `sessionId` | Running? Current phrase |
| `voiceover_get_settings` | `sessionId` | Caption/Braille window, magnification, version. `notExposed[]` lists unreadable settings |
| `voiceover_set_settings` | `sessionId`, `captionWindowEnabled?`, `brailleWindowEnabled?`, `cursorMagnification?` | Only AppleScript-settable settings |
| `voiceover_open_url` | `sessionId`, `url`, `loadTimeoutMs?`, `moveToWebContent?` | Safari navigation. `data.page.loadDetection` |
| `voiceover_reload_page` | `sessionId` | Reload |
| `voiceover_get_current_url` / `voiceover_get_page_title` | `sessionId` | Safari front document |
| `voiceover_move_next` / `_previous` / `_first` / `_last` | `sessionId` | VO cursor movement |
| `voiceover_move_to_web_content` | `sessionId`, `maxSteps?` | Put VO cursor in the page |
| `voiceover_activate` | `sessionId` | VO-Space |
| `voiceover_interact` / `voiceover_stop_interacting` | `sessionId` | VO-Shift-Down / Up |
| `voiceover_find_element` | `sessionId`, `by: type\|text`, `type?`, `text?`, `direction?`, `maxSteps?` | Types: heading, link, formControl, list, table, graphic, button, textField, landmark |
| `voiceover_get_current_announcement` | `sessionId` | Last phrase, no action |
| `voiceover_read_current_element` | `sessionId` | `text under cursor` + last phrase |
| `voiceover_get_announcement_history` | `sessionId`, `limit?` | Phrases captured by the server in this session |

## Error codes

| Code | Meaning | What to do |
|---|---|---|
| `VOICEOVER_NOT_RUNNING` | VoiceOver off | `voiceover_start` |
| `VOICEOVER_APPLESCRIPT_DISABLED` | "Allow VoiceOver to be controlled with AppleScript" is off | Worker admin must enable it in VoiceOver Utility |
| `AUTOMATION_PERMISSION_DENIED` | TCC Automation denied | Worker admin approves in System Settings |
| `ACCESSIBILITY_PERMISSION_DENIED` | Keystroke navigation not allowed | Grant Accessibility; or use `by:"text"` navigation |
| `SAFARI_NOT_RUNNING` / `NO_SAFARI_WINDOW` | No page open | `voiceover_open_url` |
| `ELEMENT_NOT_FOUND` | VoiceOver never announced the target | Check `data.visited`; the element may be unlabelled (a real defect) |
| `DESKTOP_BUSY` / `QUEUE_FULL` | Another session holds the Mac | Retry later |
| `SESSION_NOT_FOUND` | Wrong/expired/foreign session | Create a new session |
| `TIMEOUT` / `CANCELLED` | Command took too long / was cancelled | Retry once; check the worker |
| `INVALID_INPUT` | Bad arguments or disallowed URL | Fix input |
