import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext } from "./common.js";
import { registerControlTools } from "./controlTools.js";
import { registerNavigationTools } from "./navigationTools.js";
import { registerSessionTools } from "./sessionTools.js";

export function registerAllTools(server: McpServer, ctx: ToolContext): void {
  registerSessionTools(server, ctx);
  registerControlTools(server, ctx);
  registerNavigationTools(server, ctx);
}

export type { ToolContext } from "./common.js";
