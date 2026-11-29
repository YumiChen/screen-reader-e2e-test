import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { isAutomationError, type ActionResult, type Announcement, type CaptureOptions } from "@voiceover-testing/macos-automation";
import { z } from "zod";
import { principalFromAuth, type Principal } from "../security/principal.js";
import { SessionError, type SessionManager, type TestSession } from "../sessions/sessionManager.js";
import type { VoiceOverBackend } from "../services/backend.js";
import type { AuditLog, Logger } from "../utils/logger.js";

export interface ToolContext {
  sessions: SessionManager;
  backend: VoiceOverBackend;
  audit: AuditLog;
  logger: Logger;
  version: string;
  /** Used only when MCP_AUTH_MODE=none (loopback dev). */
  anonymousPrincipal: Principal | null;
}

// ------------------------------------------------------------------ schemas

export const ErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  remediation: z.string().optional(),
  osStatus: z.number().optional(),
});

export const AnnouncementDetailSchema = z.object({
  text: z.string().nullable().describe("Exact text from VoiceOver. null = not captured."),
  changed: z.boolean().describe("False if VoiceOver's last phrase was the same before and after the action."),
  source: z.enum(["voiceover-last-phrase", "voiceover-text-under-cursor"]),
  capturedAt: z.string(),
  waitedMs: z.number(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});

/** Every tool returns this envelope as structuredContent. */
export const ToolResultShape = {
  success: z.boolean(),
  sessionId: z.string().nullable(),
  action: z.string(),
  announcement: z.string().nullable().describe("Actual VoiceOver output for this action, or null if none/not captured."),
  announcementDetail: AnnouncementDetailSchema.optional(),
  method: z.enum(["applescript", "commander", "keystroke", "none"]).optional(),
  timestamp: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
  limitations: z.array(z.string()).optional(),
  error: ErrorSchema.optional(),
};
export const ToolResultSchema = z.object(ToolResultShape);
export type ToolResult = z.infer<typeof ToolResultSchema>;

export const sessionIdSchema = z
  .string()
  .regex(/^vo-[0-9a-f-]{36}$/, "invalid session id")
  .describe("Session ID returned by voiceover_create_session");

export interface ToolOutcome {
  sessionId: string | null;
  announcement?: (Omit<Announcement, "source"> & { source: "voiceover-last-phrase" | "voiceover-text-under-cursor" }) | null;
  method?: ToolResult["method"];
  data?: Record<string, unknown>;
  limitations?: string[];
  /** Report the result as a failure (e.g. element not found) without throwing. */
  failure?: { code: string; message: string; remediation?: string };
}

export interface CallContext {
  principal: Principal;
  signal: AbortSignal;
}

// ------------------------------------------------------------------ helpers

export function toErrorShape(e: unknown, logger: Logger): z.infer<typeof ErrorSchema> {
  if (isAutomationError(e)) return e.toJSON();
  if (e instanceof SessionError) return e.toJSON();
  if (e instanceof z.ZodError) return { code: "INVALID_INPUT", message: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  logger.error("unexpected tool error", { err: e });
  return { code: "INTERNAL_ERROR", message: "Internal server error" };
}

export function captureOptions(s: TestSession, signal: AbortSignal): CaptureOptions {
  return { settleTimeoutMs: s.config.settleTimeoutMs, stableMs: s.config.stableMs, timeoutMs: s.config.commandTimeoutMs, signal };
}

export function limitationsFor(r: ActionResult): string[] {
  const out: string[] = [];
  if (r.announcement.text === null) out.push("VoiceOver's announcement could not be read; do not treat this step as passed.");
  else if (!r.announcement.changed)
    out.push("VoiceOver's last phrase did not change. The cursor may not have moved, or VoiceOver spoke identical text.");
  if (r.method === "keystroke") out.push("Sent as a VoiceOver keyboard command through System Events (no AppleScript equivalent). Requires Accessibility permission.");
  if (r.method === "commander") out.push("Executed through a named VoiceOver Commander command.");
  return out;
}

export function recordAction(ctx: ToolContext, s: TestSession, r: ActionResult): void {
  ctx.sessions.record(s, {
    timestamp: r.announcement.capturedAt,
    action: r.action,
    method: r.method,
    announcement: r.announcement.text,
    changed: r.announcement.changed,
    source: r.announcement.source,
  });
}

export function actionOutcome(sessionId: string, r: ActionResult, data?: Record<string, unknown>): ToolOutcome {
  return { sessionId, announcement: r.announcement, method: r.method, limitations: limitationsFor(r), ...(data ? { data } : {}) };
}

/**
 * Register a tool with strict input/output schemas plus uniform auth, error
 * handling and audit logging.
 */
export function defineTool<Shape extends z.ZodRawShape>(
  server: McpServer,
  ctx: ToolContext,
  name: string,
  def: { title: string; description: string; inputSchema: Shape; annotations?: ToolAnnotations },
  handler: (args: z.infer<z.ZodObject<Shape>>, call: CallContext) => Promise<ToolOutcome>,
): void {
  const strictInput = z.object(def.inputSchema).strict();
  server.registerTool(
    name,
    {
      title: def.title,
      description: def.description,
      inputSchema: strictInput,
      outputSchema: ToolResultShape,
      ...(def.annotations ? { annotations: def.annotations } : {}),
    },
    (async (args: unknown, extra: { signal: AbortSignal; authInfo?: Parameters<typeof principalFromAuth>[0] }) => {
      const started = Date.now();
      const principal = principalFromAuth(extra.authInfo) ?? ctx.anonymousPrincipal;
      const action = name.replace(/^voiceover_/, "");
      const rawSession = (args as { sessionId?: unknown })?.sessionId;
      const sessionHint = typeof rawSession === "string" ? rawSession : null;
      let result: ToolResult;
      try {
        if (!principal) throw new SessionError("SESSION_NOT_FOUND", "Unauthenticated");
        const parsed = strictInput.parse(args ?? {});
        const out = await handler(parsed as z.infer<z.ZodObject<Shape>>, { principal, signal: extra.signal });
        result = {
          success: !out.failure,
          sessionId: out.sessionId,
          action,
          announcement: out.announcement?.text ?? null,
          ...(out.announcement ? { announcementDetail: out.announcement } : {}),
          ...(out.method ? { method: out.method } : {}),
          timestamp: new Date().toISOString(),
          ...(out.data ? { data: out.data } : {}),
          ...(out.limitations && out.limitations.length ? { limitations: out.limitations } : {}),
          ...(out.failure ? { error: out.failure } : {}),
        };
      } catch (e) {
        result = { success: false, sessionId: sessionHint, action, announcement: null, timestamp: new Date().toISOString(), error: toErrorShape(e, ctx.logger) };
      }
      ctx.audit.record({
        event: "tool_call",
        ...(principal ? { principal: principal.id, clientId: principal.clientId } : {}),
        tool: name,
        sessionId: result.sessionId,
        success: result.success,
        ...(result.error ? { errorCode: result.error.code } : {}),
        durationMs: Date.now() - started,
      });
      return {
        content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
        ...(result.success ? {} : { isError: true }),
      };
    }) as never,
  );
}
