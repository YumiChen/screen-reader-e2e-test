#!/usr/bin/env bash
set -euo pipefail
LABEL="com.voiceover-testing.mcp-server"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
echo "Removed LaunchAgent $LABEL (config in ~/.config/voiceover-mcp left in place)."
