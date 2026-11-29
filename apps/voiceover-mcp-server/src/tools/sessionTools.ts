import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { defineTool, sessionIdSchema, type ToolContext } from "./common.js";

export function registerSessionTools(server: McpServer, ctx: ToolContext): void {
  defineTool(
    server,
    ctx,
    "voiceover_health_check",
    {
      title: "Check VoiceOver worker readiness",
      description:
        "Checks the macOS worker: OS version, hardware/VM, GUI session, VoiceOver, AppleScript control, Accessibility and Automation permissions, Safari, and tool versions. Call this first. If `data.ready` is false, read each failed check's remediation.",
      inputSchema: {
        probePermissions: z.boolean().default(true).describe("Send harmless Apple events to test TCC permissions."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      const report = await ctx.backend.preflight({ probePermissions: args.probePermissions });
      const voiceOverRunning = await ctx.backend.voiceOver.isRunning().catch(() => false);
      return {
        sessionId: null,
        method: "none",
        data: {
          ready: report.ok,
          serverVersion: ctx.version,
          voiceOverRunning,
          scheduler: ctx.sessions.stats(),
          environment: report.environment,
          checks: report.checks,
        },
        ...(report.ok ? {} : { limitations: report.checks.filter((c) => c.status === "fail").map((c) => `${c.title}: ${c.remediation ?? c.detail}`) }),
      };
    },
  );

  defineTool(
    server,
    ctx,
    "voiceover_create_session",
    {
      title: "Create a VoiceOver test session",
      description:
        "Gets exclusive use of the macOS VoiceOver desktop. Only one session can be active per worker; if one exists, this waits in a queue and then fails with DESKTOP_BUSY. Always close the session when done.",
      inputSchema: {
        name: z.string().min(1).max(120).regex(/^[\p{L}\p{N} ._:/-]+$/u, "letters, numbers, spaces and ._:/- only"),
        config: z
          .object({
            settleTimeoutMs: z.number().int().min(100).max(30_000).optional(),
            stableMs: z.number().int().min(0).max(5_000).optional(),
            commandTimeoutMs: z.number().int().min(1_000).max(300_000).optional(),
            stopVoiceOverOnClose: z.boolean().optional(),
          })
          .strict()
          .optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args, call) => {
      const cfg = Object.fromEntries(Object.entries(args.config ?? {}).filter(([, v]) => v !== undefined));
      const s = await ctx.sessions.create(call.principal.id, args.name, cfg, call.signal);
      ctx.audit.record({ event: "session_created", principal: call.principal.id, sessionId: s.id });
      return { sessionId: s.id, method: "none", data: { name: s.name, createdAt: s.createdAt, config: s.config } };
    },
  );

  defineTool(
    server,
    ctx,
    "voiceover_close_session",
    {
      title: "Close a VoiceOver test session",
      description: "Ends the session and frees the desktop. If this session started VoiceOver and stopVoiceOverOnClose is true, VoiceOver is quit.",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args, call) => {
      const s = await ctx.sessions.close(args.sessionId, call.principal.id);
      ctx.audit.record({ event: "session_closed", principal: call.principal.id, sessionId: s.id });
      return { sessionId: s.id, method: "none", data: { state: s.state, commandCount: s.commandCount, historyLength: s.history.length } };
    },
  );

  defineTool(
    server,
    ctx,
    "voiceover_get_session_status",
    {
      title: "Get session status",
      description: "Returns the session's state, current action, command count, last error, idle expiry and queue depth.",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { readOnlyHint: true },
    },
    async (args, call) => {
      const status = ctx.sessions.status(args.sessionId, call.principal.id);
      return { sessionId: args.sessionId, method: "none", data: status };
    },
  );
}
