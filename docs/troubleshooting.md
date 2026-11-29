# Troubleshooting

Start with `node packages/macos-automation/dist/cli/preflight.js` on the worker. Every FAIL line includes its remediation.

| Symptom | Cause | Fix |
|---|---|---|
| `VOICEOVER_APPLESCRIPT_DISABLED`, or osascript error `-10000` from VoiceOver | AppleScript control off | VoiceOver Utility > General > "Allow VoiceOver to be controlled with AppleScript" |
| `AUTOMATION_PERMISSION_DENIED` (`-1743`) | Automation consent denied/never given | System Settings > Privacy & Security > Automation → enable VoiceOver/Safari/System Events for Terminal or node. If no entry exists, `tccutil reset AppleEvents` and re-run preflight to get the prompt again |
| `ACCESSIBILITY_PERMISSION_DENIED` (`-1719` / `-25211`) | No assistive access | Add the server's process (Terminal or node) under Accessibility |
| Preflight probe times out | Consent dialog waiting on the Mac's screen | Connect over Screen Sharing and click Allow |
| Works from Terminal, fails under LaunchAgent | Permissions belong to Terminal, not node | Approve the `node` binary path from the plist |
| `gui-session` check fails | Server started over SSH or as a daemon | Use the LaunchAgent in the logged-in user session |
| VoiceOver starts but nothing is announced | No audio device (VMs), or muted | Announcements are still captured via `last phrase`; audio isn't required |
| `move_to_web_content` can't find the web area | VO cursor in toolbar / sidebar; wording differs by macOS | Check `data.visited`; close Safari sidebars; report the wording so `WEB_AREA_MARKER` can be extended |
| Announcement contains a notification | Notification became the last phrase | Turn on Do Not Disturb on the worker |
| Same assertions flake | Hints / late speech | Raise session `settleTimeoutMs` / `stableMs`; turn off hints |
| `DESKTOP_BUSY` | Another session active | Wait; idle sessions expire (`SESSION_IDLE_TIMEOUT_MS`); CI should use `concurrency:` |
| 401 from client | Token/header missing; OAuth audience mismatch | Check client config. For OAuth the token `aud` must equal `MCP_PUBLIC_URL` + `MCP_BASE_PATH` |
| 403 "Host not allowed" | Proxy sends a Host not in `MCP_ALLOWED_HOSTS` | Add the public hostname |
| SSE stream cut off | Proxy buffering | Caddy `flush_interval -1`; nginx `proxy_buffering off` |
