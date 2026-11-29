# VoiceOver concepts and commands

**VO keys** = Control-Option (or Caps Lock). The tools perform these for you; this is so you can reason about what happened.

| Keyboard | Meaning | Tool |
|---|---|---|
| VO-Right / VO-Left | Next / previous item | `voiceover_move_next` / `_previous` |
| VO-Home / VO-End (Fn-arrows) | First / last item in container | `voiceover_move_first` / `_last` |
| VO-Space | Activate | `voiceover_activate` |
| VO-Shift-Down / Up | Interact / stop interacting | `voiceover_interact` / `voiceover_stop_interacting` |
| VO-Cmd-H / VO-Cmd-Shift-H | Next / previous heading | `find_element type=heading` |
| VO-Cmd-L | Next link | `type=link` |
| VO-Cmd-J | Next form control | `type=formControl` |
| VO-Cmd-X / VO-Cmd-T / VO-Cmd-G | Next list / table / graphic | `type=list/table/graphic` |
| Commander "find next landmark" | Next landmark | `type=landmark` |
| Commander "find next button" / "find next field" | Next button / text field | `type=button` / `textField` |

## How VoiceOver reads a web element

Typical order: **name, (value), role, state, (description/hint)**. For example:
- `Email address, required, edit text`
- `Sign in, button`
- `Products, heading level 2`
- `Main, navigation` (landmark)
- `Accept terms, unticked, tickbox`. British English voices say "tickbox"; US voices say "checkbox".

Wording varies with macOS version, voice language and **verbosity** (VoiceOver Utility > Verbosity). Hints ("You are currently on a button…") usually arrive after a delay and may not appear in `last phrase`.

## What the scripting interface can't do

- No full speech history. `get_announcement_history` holds only phrases the server captured.
- No speech rate, voice or verbosity changes over AppleScript.
- No rotor over AppleScript. Use `find_element` by type, which uses the same quick-nav commands.
- `last phrase` has no sequence number. If an action produces the same text twice, `changed=false`.

## Interaction model in Safari

The page is a "web area" (VoiceOver says "<title>, HTML content" or "web content"). The VO cursor must be inside it before item navigation reaches page content. `moveToWebContent: true` handles this. Inside a group or table you may need `voiceover_interact` to go deeper and `voiceover_stop_interacting` to come out.
