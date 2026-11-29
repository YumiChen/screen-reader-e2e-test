#!/usr/bin/env node
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadRunnerConfig } from "./config.js";
import type { VoiceOverDriver } from "./driver.js";
import { McpDriver } from "./drivers/mcpDriver.js";
import { parseFeatureFile, type ParsedScenario } from "./parser.js";
import { toHtml } from "./report/html.js";
import { toJson } from "./report/json.js";
import { runSuite } from "./runner.js";
import { STEP_CATALOG } from "./steps.js";

const HELP = `vo-gherkin: run Gherkin accessibility scenarios against real macOS VoiceOver

Usage:
  vo-gherkin run <feature files or dirs...> [options]
  vo-gherkin steps                      list supported step phrases
  vo-gherkin check <files...>           parse features and report undefined steps (no VoiceOver needed)

Options:
  --driver mcp|local     mcp: remote voiceover-mcp-server (default). local: this Mac.
  --url <url>            MCP endpoint (default: $VOICEOVER_MCP_URL)
  --config <file>        runner config JSON (baseUrl, pages, maxSteps, ...)
  --base-url <url>       override config.baseUrl
  --out <dir>            report directory (default: reports)
  --suite <name>         suite name (default: config.suiteName or first feature name)
  --tags <@a,@b>         only scenarios with one of these tags

Auth: the bearer token is read from $VOICEOVER_MCP_TOKEN. Never put it in config files.
Exit codes: 0 passed, 1 mandatory scenario failed, 2 suite error / usage error.`;

async function collect(paths: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const p of paths) {
    const s = await stat(p);
    if (s.isDirectory()) {
      for (const e of await readdir(p, { withFileTypes: true })) {
        const full = join(p, e.name);
        if (e.isDirectory()) out.push(...(await collect([full])));
        else if (e.name.endsWith(".feature")) out.push(full);
      }
    } else out.push(p);
  }
  return out.sort();
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      driver: { type: "string", default: "mcp" },
      url: { type: "string" },
      config: { type: "string" },
      "base-url": { type: "string" },
      out: { type: "string", default: "reports" },
      suite: { type: "string" },
      tags: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [cmd, ...rest] = positionals;
  if (values.help || !cmd) {
    console.log(HELP);
    return cmd ? 0 : 2;
  }
  if (cmd === "steps") {
    console.log(STEP_CATALOG.join("\n"));
    return 0;
  }

  const files = await collect(rest.length ? rest : ["features"]);
  if (files.length === 0) {
    console.error("No .feature files found");
    return 2;
  }
  const scenarios: ParsedScenario[] = [];
  for (const f of files) scenarios.push(...(await parseFeatureFile(f)));

  if (cmd === "check") {
    const { findStep } = await import("./steps.js");
    let bad = 0;
    for (const sc of scenarios) for (const st of sc.steps) if (!findStep(st.text)) { bad++; console.log(`UNDEFINED ${sc.uri} :: ${sc.name} :: ${st.keyword} ${st.text}`); }
    console.log(`${scenarios.length} scenarios, ${bad} undefined steps`);
    return bad ? 1 : 0;
  }
  if (cmd !== "run") {
    console.error(`Unknown command: ${cmd}\n\n${HELP}`);
    return 2;
  }

  const config = await loadRunnerConfig(values.config);
  if (values["base-url"]) config.baseUrl = values["base-url"];

  let driver: VoiceOverDriver;
  if (values.driver === "local") {
    if (process.platform !== "darwin") {
      console.error("--driver local requires macOS. Use --driver mcp to run against a remote worker.");
      return 2;
    }
    const { LocalDriver } = await import("./drivers/localDriver.js");
    driver = new LocalDriver();
  } else if (values.driver === "mcp") {
    const url = values.url ?? process.env["VOICEOVER_MCP_URL"];
    if (!url) {
      console.error("Set --url or VOICEOVER_MCP_URL to the remote MCP endpoint (e.g. https://voiceover.example.com/mcp)");
      return 2;
    }
    const token = process.env["VOICEOVER_MCP_TOKEN"];
    driver = new McpDriver({ url, ...(token ? { token } : {}) });
  } else {
    console.error(`Unknown driver: ${values.driver}`);
    return 2;
  }

  const suiteName = values.suite ?? config.suiteName ?? scenarios[0]?.feature ?? basename(files[0]!);
  const report = await runSuite(scenarios, {
    suiteName,
    config,
    driver,
    ...(values.tags ? { tags: values.tags.split(",").map((t) => t.trim()) } : {}),
    onScenario: (s) => console.log(`${s.status.toUpperCase().padEnd(7)} ${s.name}${s.error ? `\n        ${s.error}` : ""}`),
  });

  const outDir = resolve(values.out!);
  await mkdir(outDir, { recursive: true });
  const slug = suiteName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "suite";
  await writeFile(join(outDir, `${slug}.json`), toJson(report));
  await writeFile(join(outDir, `${slug}.html`), toHtml(report));
  const s = report.summary;
  console.log(`\n${report.status.toUpperCase()}: ${s.passed} passed, ${s.failed} failed, ${s.errors} errors, ${s.skipped} skipped (${s.optionalFailures} optional failures)`);
  if (report.error) console.log(`Suite error: ${report.error}`);
  console.log(`Reports: ${join(outDir, slug)}.{json,html}`);
  return report.status === "passed" ? 0 : report.status === "failed" ? 1 : 2;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(2);
  },
);
