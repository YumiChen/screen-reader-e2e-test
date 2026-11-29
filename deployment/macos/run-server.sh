#!/usr/bin/env bash
# LaunchAgent entry point: load env file (without exporting it to child shells) and start the server.
set -euo pipefail
ENV_FILE="${1:?env file}"; ROOT="${2:?repo root}"; NODE="${3:-node}"
set -a; # shellcheck disable=SC1090
source "$ENV_FILE"; set +a
exec "$NODE" "$ROOT/apps/voiceover-mcp-server/dist/index.js"
