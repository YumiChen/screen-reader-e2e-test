#!/usr/bin/env bash
# Checks whether this Mac can act as a VoiceOver worker. Read-only.
# Usage: preflight-check.sh [--no-probe] [--json]
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "FAIL: this must run on macOS (found $(uname -s))." >&2; exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "FAIL: Node.js 20+ is required. Run deployment/macos/bootstrap.sh first." >&2; exit 1
fi
CLI="$ROOT/packages/macos-automation/dist/cli/preflight.js"
if [[ ! -f "$CLI" ]]; then
  echo "Building automation package..."; (cd "$ROOT" && corepack pnpm install --frozen-lockfile && corepack pnpm build) >/dev/null
fi
exec node "$CLI" "$@"
