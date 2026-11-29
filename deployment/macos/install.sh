#!/usr/bin/env bash
# Install voiceover-mcp-server as a per-user LaunchAgent.
# Not a LaunchDaemon: VoiceOver lives in the user's GUI (Aqua) session.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL="com.voiceover-testing.mcp-server"
CONFIG_DIR="${VOICEOVER_MCP_CONFIG_DIR:-$HOME/.config/voiceover-mcp}"
ENV_FILE="$CONFIG_DIR/server.env"
LOG_DIR="$HOME/Library/Logs/voiceover-mcp"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
NODE_BIN="$(command -v node)"

[[ "$(uname -s)" == "Darwin" ]] || { echo "macOS only" >&2; exit 1; }
[[ -f "$ENV_FILE" ]] || { echo "Missing $ENV_FILE. Run bootstrap.sh first." >&2; exit 1; }
[[ -f "$ROOT/apps/voiceover-mcp-server/dist/index.js" ]] || (cd "$ROOT" && corepack pnpm build)

mkdir -p "$LOG_DIR" "$(dirname "$PLIST")"
sed -e "s|__LABEL__|$LABEL|g" -e "s|__NODE__|$NODE_BIN|g" -e "s|__ROOT__|$ROOT|g" \
    -e "s|__ENV_FILE__|$ENV_FILE|g" -e "s|__LOG_DIR__|$LOG_DIR|g" \
    "$ROOT/deployment/macos/launchd/com.voiceover-testing.mcp-server.plist.template" > "$PLIST"
chmod 644 "$PLIST"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl enable "gui/$(id -u)/$LABEL"
echo "Installed $PLIST"
echo "Logs: $LOG_DIR"
echo "Remember: grant Accessibility/Automation to $NODE_BIN (the LaunchAgent's process), then run:"
echo "  curl -s http://127.0.0.1:\$(grep ^MCP_PORT $ENV_FILE | cut -d= -f2)/healthz"
