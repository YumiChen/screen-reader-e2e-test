import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAllTools, type ToolContext } from "./tools/index.js";

export const SERVER_NAME = "voiceover-mcp-server";
export const SERVER_VERSION = "0.1.0";

const INSTRUCTIONS = `Drives real macOS VoiceOver + Safari on a remote worker.
Workflow: voiceover_health_check -> voiceover_create_session -> voiceover_start -> voiceover_open_url (moveToWebContent: true)
-> navigate (move_next / find_element) -> read 'announcement' -> voiceover_close_session.
'announcement' is VoiceOver's real output; null means it was not captured. Never treat null as a pass.
Only one session can use the desktop at a time; always close your session.`;

/** One McpServer per MCP transport session; tools share the ToolContext. */
export function createMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {}, logging: {} }, instructions: INSTRUCTIONS });
  registerAllTools(server, ctx);
  return server;
}
