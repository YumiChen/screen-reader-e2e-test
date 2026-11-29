#!/usr/bin/env bash
# REAL end-to-end on this Mac: sample app + VoiceOver + Safari + Gherkin (local driver).
# VoiceOver will start and speak. Requires a READY preflight.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
node packages/macos-automation/dist/cli/preflight.js
node apps/sample-web-app/serve.mjs & APP=$!
trap 'kill $APP 2>/dev/null || true' EXIT
for i in $(seq 1 30); do curl -sf http://127.0.0.1:4173/ >/dev/null && break; sleep 0.5; done
node packages/gherkin-runner/dist/cli.js run apps/sample-web-app/features \
  --driver local --config apps/sample-web-app/vo.config.json --out reports "$@"
