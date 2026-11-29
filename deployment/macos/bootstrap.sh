#!/usr/bin/env bash
# Prepare a Mac to be a VoiceOver worker.
#
# It does:      check macOS/GUI session, install deps, build, write a config template,
#               open the System Settings panes that need a human, run preflight.
# It does NOT:  disable SIP, edit the TCC database, or write to /private/var/db/Accessibility.
#               Those permissions must be approved interactively or through MDM (see docs/installation.md).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG_DIR="${VOICEOVER_MCP_CONFIG_DIR:-$HOME/.config/voiceover-mcp}"

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[[ "$(uname -s)" == "Darwin" ]] || die "bootstrap.sh must run on macOS."
[[ "$(launchctl managername)" == "Aqua" ]] || die "Run this from the logged-in desktop session (Terminal / Screen Sharing), not plain SSH. VoiceOver needs the Aqua session."
[[ "$(stat -f %Su /dev/console)" == "$USER" ]] || die "The console user is $(stat -f %Su /dev/console), not $USER. Log in at the console as the worker user."

say "Checking Node.js"
if ! command -v node >/dev/null 2>&1 || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]]; then
  if command -v brew >/dev/null 2>&1; then
    brew install node@22 && brew link --overwrite node@22
  else
    die "Install Node.js 20+ (https://nodejs.org or Homebrew) and re-run."
  fi
fi
node --version

say "Installing and building"
cd "$ROOT"
corepack enable >/dev/null 2>&1 || true
corepack pnpm install --frozen-lockfile
corepack pnpm build

say "Writing config template to $CONFIG_DIR/server.env"
mkdir -p "$CONFIG_DIR"; chmod 700 "$CONFIG_DIR"
if [[ ! -f "$CONFIG_DIR/server.env" ]]; then
  TOKEN="$(openssl rand -hex 32)"
  sed "s|^MCP_API_TOKEN=.*|MCP_API_TOKEN=$TOKEN|" "$ROOT/apps/voiceover-mcp-server/.env.example" > "$CONFIG_DIR/server.env"
  chmod 600 "$CONFIG_DIR/server.env"
  echo "Generated an API token in $CONFIG_DIR/server.env (mode 600). Copy it into your secret manager; it isn't printed here."
else
  echo "Keeping existing $CONFIG_DIR/server.env"
fi

say "Manual approvals required (macOS doesn't allow scripting these)"
cat <<'TXT'
 1. VoiceOver Utility > General > tick "Allow VoiceOver to be controlled with AppleScript"
    (opening now; an administrator must authenticate).
 2. System Settings > Privacy & Security > Accessibility: add the app that runs the server
    (Terminal for manual runs; the node binary for the LaunchAgent).
 3. Automation prompts ("… wants to control VoiceOver / Safari / System Events"): click Allow.
    Preflight triggers them below.
 4. Optional: Focus/Do Not Disturb on, so notifications don't interrupt announcements.
TXT
open -a "VoiceOver Utility" || true
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" || true
read -r -p "Press Enter when you've done steps 1-2..." _

say "Running preflight (may show Automation consent dialogs; click Allow)"
if node "$ROOT/packages/macos-automation/dist/cli/preflight.js"; then
  say "Worker is READY. Next: deployment/macos/install.sh to install the LaunchAgent."
else
  die "Preflight failed. Fix the items marked FAIL above (remediation shown) and re-run deployment/macos/preflight-check.sh."
fi
