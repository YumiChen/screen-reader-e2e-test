#!/usr/bin/env node
// Connectivity check: node check-connection.mjs  (uses VOICEOVER_MCP_URL / VOICEOVER_MCP_TOKEN)
// Needs @modelcontextprotocol/sdk installed (npm i @modelcontextprotocol/sdk).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const url = process.env.VOICEOVER_MCP_URL, token = process.env.VOICEOVER_MCP_TOKEN;
if (!url) { console.error("Set VOICEOVER_MCP_URL"); process.exit(2); }
const health = await fetch(new URL("/healthz", url)).then((r) => r.json()).catch((e) => ({ error: String(e) }));
console.log("healthz:", health);
const client = new Client({ name: "connection-check", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: token ? { Authorization: `Bearer ${token}` } : {} } }));
const r = await client.callTool({ name: "voiceover_health_check", arguments: { probePermissions: false } });
const d = r.structuredContent?.data ?? {};
console.log(`MCP OK. Worker ready=${d.ready}; macOS ${d.environment?.macosVersion}; VoiceOver ${d.environment?.voiceOverVersion}`);
for (const c of d.checks ?? []) if (c.status === "fail") console.log(`  FAIL ${c.title}: ${c.remediation ?? c.detail}`);
await client.close();
process.exit(d.ready ? 0 : 1);
