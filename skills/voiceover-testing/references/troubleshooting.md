# Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| No `voiceover_*` tools | MCP server not configured in this agent | See mcp-tools.md § Connecting |
| 401 / "Invalid access token" | Token missing or wrong | User fixes their agent's MCP config; never paste tokens into chat |
| `data.ready: false` | Worker not provisioned | Relay each failed check's remediation to the worker admin |
| `VOICEOVER_APPLESCRIPT_DISABLED` | VoiceOver Utility setting off | Admin enables it on the Mac (interactive) |
| `ACCESSIBILITY_PERMISSION_DENIED` on heading/link navigation | Keystrokes not permitted | Admin grants Accessibility, or use `find_element by:"text"` |
| `open_url` returns `loadDetection: "timeout"` | Slow page or redirect loop | Raise `loadTimeoutMs`; check the URL works from the worker |
| `move_to_web_content` → `ELEMENT_NOT_FOUND` | VO cursor stuck in toolbar, or a different Safari layout | Retry once; `move_first` then `move_next` and read `visited` |
| `changed: false` repeatedly | End of content, or the cursor is inside a group | `voiceover_stop_interacting`, or `move_to_web_content` |
| Live-region text missing | Already overwritten by a later phrase | `I wait …` then `get_current_announcement`; mark such checks `@optional` |
| `DESKTOP_BUSY` | Another session active | Wait; sessions expire after the idle timeout |
| Announcement wording differs between runs | VoiceOver hints arriving late | Increase session `settleTimeoutMs` / `stableMs` |
