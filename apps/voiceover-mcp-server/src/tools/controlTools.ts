import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { defineTool, sessionIdSchema, type ToolContext } from "./common.js";

/** VoiceOver lifecycle/settings and Safari controls. */
export function registerControlTools(server: McpServer, ctx: ToolContext): void {
  const { sessions, backend } = ctx;

  // ------------------------------------------------------------ VoiceOver

  defineTool(
    server,
    ctx,
    "voiceover_start",
    {
      title: "Start VoiceOver",
      description: "Starts VoiceOver on the worker and waits until it responds to AppleScript. Does nothing if it's already running.",
      inputSchema: { sessionId: sessionIdSchema },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "start", async (s) => {
        const r = await backend.voiceOver.start({ signal: call.signal });
        if (!r.alreadyRunning) s.startedVoiceOver = true;
        const ann = await backend.voiceOver.currentAnnouncement({ signal: call.signal });
        return { sessionId: s.id, method: "applescript", announcement: ann, data: { ...r, startedBySession: s.startedVoiceOver } };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_stop",
    {
      title: "Stop VoiceOver",
      description: "Quits VoiceOver on the worker.",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "stop", async (s) => {
        const r = await backend.voiceOver.stop({ signal: call.signal });
        s.startedVoiceOver = false;
        return { sessionId: s.id, method: "applescript", data: r };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_get_status",
    {
      title: "Get VoiceOver status",
      description: "Reports whether VoiceOver is running and, if it is, its current last phrase.",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { readOnlyHint: true },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "get_status", async (s) => {
        const running = await backend.voiceOver.isRunning(call.signal);
        if (!running) return { sessionId: s.id, method: "none", announcement: null, data: { running } };
        const ann = await backend.voiceOver.currentAnnouncement({ signal: call.signal });
        return { sessionId: s.id, method: "applescript", announcement: ann, data: { running } };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_get_settings",
    {
      title: "Get VoiceOver settings",
      description:
        "Returns the VoiceOver settings exposed through AppleScript (caption window, Braille window, cursor magnification) plus version and AppleScript-control preference. `notExposed` lists settings AppleScript can't read (speech rate, voice, verbosity…).",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { readOnlyHint: true },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "get_settings", async (s) => {
        const settings = await backend.voiceOver.getSettings({ signal: call.signal });
        return { sessionId: s.id, method: "applescript", data: { settings } };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_set_settings",
    {
      title: "Set VoiceOver settings",
      description:
        "Changes the settings VoiceOver exposes through AppleScript. Speech rate, voice and verbosity are NOT settable over AppleScript; configure them in VoiceOver Utility on the worker. Requests for them are rejected, not ignored.",
      inputSchema: {
        sessionId: sessionIdSchema,
        captionWindowEnabled: z.boolean().optional(),
        brailleWindowEnabled: z.boolean().optional(),
        cursorMagnification: z.number().min(1).max(10).optional(),
      },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "set_settings", async (s) => {
        const { sessionId: _sid, ...changes } = args;
        const clean = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
        if (Object.keys(clean).length === 0) {
          return { sessionId: s.id, method: "none", failure: { code: "INVALID_INPUT", message: "No settings supplied" } };
        }
        const settings = await backend.voiceOver.setSettings(clean, { signal: call.signal });
        return { sessionId: s.id, method: "applescript", data: { settings, applied: Object.keys(clean) } };
      }, call.signal),
  );

  // ------------------------------------------------------------ Safari

  defineTool(
    server,
    ctx,
    "voiceover_open_url",
    {
      title: "Open a URL in Safari",
      description:
        "Opens an http(s) URL in Safari's front window and waits until URL and title stop changing (Safari exposes no load state over AppleScript). Returns VoiceOver's announcement after loading. Set moveToWebContent to also put the VO cursor inside the page.",
      inputSchema: {
        sessionId: sessionIdSchema,
        url: z.string().url().max(2048),
        loadTimeoutMs: z.number().int().min(1_000).max(120_000).optional(),
        moveToWebContent: z.boolean().default(false),
      },
      annotations: { openWorldHint: true },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "open_url", async (s) => {
        const load = await backend.safari.openUrl(args.url, { signal: call.signal, ...(args.loadTimeoutMs ? { loadTimeoutMs: args.loadTimeoutMs } : {}) });
        const limitations = load.loadDetection === "timeout" ? ["Page title/URL did not settle before the load timeout; the page may still be loading."] : [];
        const voRunning = await backend.voiceOver.isRunning(call.signal);
        if (!voRunning) {
          return { sessionId: s.id, method: "applescript", announcement: null, data: { page: load }, limitations: [...limitations, "VoiceOver is not running; no announcement captured."] };
        }
        if (args.moveToWebContent) {
          const r = await backend.moveToWebContent({ settleTimeoutMs: s.config.settleTimeoutMs, stableMs: s.config.stableMs, signal: call.signal });
          if (r.interact) {
            ctx.sessions.record(s, { timestamp: r.interact.announcement.capturedAt, action: "move_to_web_content", method: r.interact.method, announcement: r.interact.announcement.text, changed: r.interact.announcement.changed, source: r.interact.announcement.source });
          }
          return {
            sessionId: s.id,
            method: "applescript",
            announcement: r.interact?.announcement ?? null,
            data: { page: load, webContent: { found: r.found, steps: r.steps, visited: r.visited } },
            limitations: r.found ? limitations : [...limitations, "VoiceOver never announced the web area; the VO cursor is not in the page."],
            ...(r.found ? {} : { failure: { code: "ELEMENT_NOT_FOUND", message: "Could not move the VoiceOver cursor into the web content" } }),
          };
        }
        const ann = await backend.voiceOver.currentAnnouncement({ signal: call.signal });
        return { sessionId: s.id, method: "applescript", announcement: ann, data: { page: load }, limitations };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_reload_page",
    {
      title: "Reload the current page",
      description: "Reloads Safari's front document by re-assigning its URL, then waits for it to settle.",
      inputSchema: { sessionId: sessionIdSchema, loadTimeoutMs: z.number().int().min(1_000).max(120_000).optional() },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "reload_page", async (s) => {
        const load = await backend.safari.reload({ signal: call.signal, ...(args.loadTimeoutMs ? { loadTimeoutMs: args.loadTimeoutMs } : {}) });
        return { sessionId: s.id, method: "applescript", data: { page: load } };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_get_current_url",
    {
      title: "Get current URL",
      description: "Returns the URL of Safari's front document.",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { readOnlyHint: true },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "get_current_url", async (s) => {
        const st = await backend.safari.getState(call.signal);
        return { sessionId: s.id, method: "applescript", data: { url: st.url } };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_get_page_title",
    {
      title: "Get page title",
      description: "Returns the title of Safari's front document.",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { readOnlyHint: true },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "get_page_title", async (s) => {
        const st = await backend.safari.getState(call.signal);
        return { sessionId: s.id, method: "applescript", data: { title: st.title, url: st.url } };
      }, call.signal),
  );
}
