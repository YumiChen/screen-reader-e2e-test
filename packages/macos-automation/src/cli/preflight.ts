#!/usr/bin/env node
import { OsascriptRunner } from "../applescript.js";
import { NodeSafeExec } from "../exec.js";
import { formatPreflight, runPreflight } from "../permissions.js";

const args = new Set(process.argv.slice(2));
if (args.has("--help") || args.has("-h")) {
  console.log(`Usage: vo-preflight [--json] [--no-probe]

Checks whether this Mac can run VoiceOver automation.
  --json      print the machine-readable report
  --no-probe  skip Apple-event permission probes (avoids consent dialogs)

Exit code: 0 ready, 1 not ready, 2 preflight crashed.`);
  process.exit(0);
}

try {
  const exec = new NodeSafeExec();
  const report = await runPreflight({ exec, runner: new OsascriptRunner(exec), probePermissions: !args.has("--no-probe") });
  console.log(args.has("--json") ? JSON.stringify(report, null, 2) : formatPreflight(report));
  process.exit(report.ok ? 0 : 1);
} catch (e) {
  console.error("Preflight failed to run:", e instanceof Error ? e.message : e);
  process.exit(2);
}
