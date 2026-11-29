---
name: voiceover-testing
description: Test web accessibility with real macOS VoiceOver on a remote worker through the voiceover MCP server. Use when asked to check how a screen reader announces a page, validate accessible names, roles and states, test keyboard and screen reader navigation, forms, headings, landmarks, dialogs, error messages or live regions, or run Gherkin accessibility scenarios. Requires the `voiceover` MCP server to be configured separately.
license: MIT
metadata:
  version: "0.1.0"
---

# VoiceOver testing

You drive **real macOS VoiceOver** on a remote Mac through MCP tools named `voiceover_*`. The tools return what VoiceOver actually said. Your job is to plan the navigation, run it, compare real announcements with expectations, and report clearly.

## Ground rules (read first)

1. **Only VoiceOver's output is evidence.** The `announcement` field comes from VoiceOver's AppleScript interface. Never infer an announcement from HTML, the DOM, or what VoiceOver "would probably say".
2. **`announcement: null` is never a pass.** It means nothing was captured. Report it as an error with the returned `error.code`.
3. **Keep observations and interpretation apart.** In reports, quote VoiceOver verbatim in one place and give your analysis separately, labelled as analysis.
4. **Read `limitations`.** For example, `changed: false` means VoiceOver's phrase didn't change, so the cursor may not have moved.
5. **One desktop, one session.** Always close your session, including after failures. If you get `DESKTOP_BUSY`, someone else is testing. Wait and retry, or tell the user.
6. **Don't ask for or handle credentials.** The MCP connection (URL + token) is configured by the user in their agent, not in this skill.

If no `voiceover_*` tools are available, stop and point the user to `references/mcp-tools.md` § Connecting.

## Workflow

1. **Understand the objective.** Which page, which components, what should a screen-reader user hear?
2. **Find or write scenarios.** Look for `*.feature` files in the repo. If there are none, draft Gherkin using `references/gherkin-guidelines.md` and show it to the user.
3. **Check the worker:** `voiceover_health_check`. If `data.ready` is false, relay each failed check's `remediation` and stop. Don't try to work around permissions.
4. **Create a session:** `voiceover_create_session { name }` → keep `sessionId`.
5. **Start VoiceOver:** `voiceover_start { sessionId }`.
6. **Open the page:** `voiceover_open_url { sessionId, url, moveToWebContent: true }`. The URL must be reachable *from the Mac worker* (not `localhost` on your machine, unless it's tunnelled).
7. **Execute each scenario step** with the navigation tools (table below). After each action, read `announcement`.
8. **Evaluate assertions** with plain string checks (contains / equals / regex), case-insensitive unless told otherwise.
9. **Record evidence:** step, tool, verbatim announcement, expected text, pass/fail.
10. **Report** (format below). `voiceover_get_announcement_history` gives the captured trail.
11. **Close:** `voiceover_close_session { sessionId }`, always, even on error.

For repeatable or CI runs, prefer the deterministic runner over doing it by hand:
`npx @voiceover-testing/gherkin-runner run features --driver mcp --config vo.config.json` (token in `VOICEOVER_MCP_TOKEN`, URL in `VOICEOVER_MCP_URL`). It writes JSON + HTML reports. See `references/gherkin-guidelines.md`.

## Choosing operations

| Goal | Tool | Notes |
|---|---|---|
| Next / previous item | `voiceover_move_next` / `voiceover_move_previous` | VO-Right / VO-Left |
| Jump to start / end of container | `voiceover_move_first` / `voiceover_move_last` | |
| Next heading, link, form control, list, table, graphic | `voiceover_find_element {by:"type", type}` | Sent as VO keystrokes (needs Accessibility on worker) |
| Next button, text field, landmark | `voiceover_find_element {by:"type", type}` | VoiceOver Commander |
| Reach an element by what VoiceOver says | `voiceover_find_element {by:"text", text, maxSteps}` | Steps until VoiceOver's own words contain `text` |
| Press a button / follow a link | `voiceover_activate` | VO-Space |
| Enter / leave a group, table, web area | `voiceover_interact` / `voiceover_stop_interacting` | |
| Get back into the page | `voiceover_move_to_web_content` | |
| Re-read without moving | `voiceover_get_current_announcement`, `voiceover_read_current_element` | |
| After an action that triggers a change (dialog, error, live region) | `voiceover_get_current_announcement` | Live updates are seen only if they are VoiceOver's latest phrase |

Full tool reference: `references/mcp-tools.md`. VoiceOver concepts: `references/voiceover-commands.md`.

## Writing expectations

- Expect the **accessible name** first ("Email address"), then the role ("edit text", "button", "heading level 2") and state ("required", "invalid data", "dimmed", "selected", "expanded").
- VoiceOver's wording depends on macOS version, verbosity and language. Treat role/state words as **needing validation** until you've seen them on the target worker; `references/accessibility-guidelines.md` lists typical phrases.
- Use `contains` for robust checks. Use exact equality only for a baseline captured on the same worker setup.

## Report format

```markdown
## VoiceOver test report: <page / suite>
Worker: macOS <ver>, VoiceOver <ver>, Safari <ver> (from health check)

| # | Scenario | Result | Expected | VoiceOver said (verbatim) |
|---|----------|--------|----------|---------------------------|
| 1 | Email field | PASS | "Email address", "edit text" | "Email address, required, edit text" |
| 2 | Password    | FAIL | "secure text field" | "Password, secure edit text" |

### Analysis (interpretation, not VoiceOver output)
- #2: the expectation's wording doesn't match VoiceOver's ("secure edit text"). The control is fine; update the expectation.

### Defects and suggested fixes
- <element>: <what a VoiceOver user experiences> → <fix, e.g. use <button>, add <label for>, aria-describedby for errors>
```

When a check fails, decide whether it's a **product defect** (missing label, wrong role, error not associated, focus not moved into the dialog) or an **expectation problem** (different but correct wording). Explain which, and why. Fix guidance: `references/accessibility-guidelines.md`. Failure modes and error codes: `references/troubleshooting.md`.
