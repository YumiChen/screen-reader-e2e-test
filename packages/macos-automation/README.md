# @voiceover-testing/macos-automation

Controlled AppleScript automation of VoiceOver and Safari, and `vo-preflight`.

- `applescript` tagged template + `str/num/keyword`: there's no way to pass raw script text to osascript.
- `NodeSafeExec`: absolute-path binary allow-list with argument validators.
- `VoiceOverController`: start/stop, move, interact, activate, commander (allow-listed), type navigation (VO keystrokes), `findByText`, announcement capture by polling `last phrase` until stable.
- `SafariController`: open/reload/state, load detected by URL+title stability.
- `runPreflight`: environment and permission checks with remediation and provisioning type.
