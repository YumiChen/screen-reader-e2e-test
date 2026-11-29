import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { FIND_TARGETS, type ActionResult, type CaptureOptions } from "@voiceover-testing/macos-automation";
import { z } from "zod";
import { actionOutcome, captureOptions, defineTool, recordAction, sessionIdSchema, type ToolContext } from "./common.js";

/** Navigation and announcement-capture tools. */
export function registerNavigationTools(server: McpServer, ctx: ToolContext): void {
  const { sessions, backend } = ctx;
  const vo = backend.voiceOver;

  const nav = (name: string, title: string, description: string, act: (opts: CaptureOptions) => Promise<ActionResult>) =>
    defineTool(server, ctx, name, { title, description, inputSchema: { sessionId: sessionIdSchema } }, async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, name, async (s) => {
        const r = await act(captureOptions(s, call.signal));
        recordAction(ctx, s, r);
        return actionOutcome(s.id, r);
      }, call.signal),
    );

  nav("voiceover_move_next", "Move to next item", "VO-Right Arrow: moves the VoiceOver cursor to the next item and returns what VoiceOver announced.", (o) => vo.move("right", o));
  nav("voiceover_move_previous", "Move to previous item", "VO-Left Arrow: moves the VoiceOver cursor to the previous item and returns what VoiceOver announced.", (o) => vo.move("left", o));
  nav("voiceover_move_first", "Move to first item", "Moves the VoiceOver cursor to the first item in the current container (VO-Home equivalent).", (o) => vo.moveTo("first item", o));
  nav("voiceover_move_last", "Move to last item", "Moves the VoiceOver cursor to the last item in the current container (VO-End equivalent).", (o) => vo.moveTo("last item", o));
  nav("voiceover_activate", "Activate current item", "VO-Space: performs the default action of the item under the VoiceOver cursor (press button, follow link, focus field).", (o) => vo.activate(o));
  nav("voiceover_interact", "Interact with item", "VO-Shift-Down: starts interacting with the current group/container.", (o) => vo.interact(o));
  nav("voiceover_stop_interacting", "Stop interacting", "VO-Shift-Up: stops interacting with the current group/container.", (o) => vo.stopInteracting(o));

  defineTool(
    server,
    ctx,
    "voiceover_move_to_web_content",
    {
      title: "Move into web content",
      description:
        "Activates Safari and moves the VoiceOver cursor into the page's web area. It steps through the window until VoiceOver announces the web area, then interacts. Fails honestly if the web area is never announced.",
      inputSchema: { sessionId: sessionIdSchema, maxSteps: z.number().int().min(1).max(60).default(20) },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "move_to_web_content", async (s) => {
        const r = await backend.moveToWebContent({ ...captureOptions(s, call.signal), maxSteps: args.maxSteps });
        if (r.interact) recordAction(ctx, s, r.interact);
        return {
          sessionId: s.id,
          method: "applescript",
          announcement: r.interact?.announcement ?? null,
          data: { found: r.found, steps: r.steps, visited: r.visited },
          ...(r.found ? {} : { failure: { code: "ELEMENT_NOT_FOUND", message: "VoiceOver never announced the web area" } }),
        };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_find_element",
    {
      title: "Find an element with VoiceOver",
      description:
        "Navigates with VoiceOver until a matching element is reached. by='type' jumps to the next/previous element of a type (heading, link, formControl, list, table, graphic, button, textField, landmark). by='text' steps item by item (or by type, if given) until VoiceOver's own announcement contains the text. Matching uses only what VoiceOver says, never the DOM.",
      inputSchema: {
        sessionId: sessionIdSchema,
        by: z.enum(["type", "text"]),
        type: z.enum(FIND_TARGETS).optional(),
        text: z.string().min(1).max(200).optional(),
        direction: z.enum(["next", "previous"]).default("next"),
        maxSteps: z.number().int().min(1).max(200).default(50),
      },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "find_element", async (s) => {
        const opts = captureOptions(s, call.signal);
        if (args.by === "type") {
          if (!args.type) return { sessionId: s.id, failure: { code: "INVALID_INPUT", message: "`type` is required when by='type'" } };
          const r = await vo.find(args.type, args.direction, opts);
          recordAction(ctx, s, r);
          const out = actionOutcome(s.id, r, { by: "type", type: args.type, direction: args.direction });
          // An unchanged phrase usually means there is no further element of that type.
          if (!r.announcement.changed) out.failure = { code: "ELEMENT_NOT_FOUND", message: `No ${args.direction} ${args.type} found (VoiceOver output did not change)` };
          return out;
        }
        if (!args.text) return { sessionId: s.id, failure: { code: "INVALID_INPUT", message: "`text` is required when by='text'" } };
        const r = await vo.findByText(args.text, { ...opts, direction: args.direction, maxSteps: args.maxSteps, ...(args.type ? { target: args.type } : {}) });
        if (r.result) recordAction(ctx, s, r.result);
        const base = r.result ? actionOutcome(s.id, r.result) : { sessionId: s.id };
        return {
          ...base,
          data: { by: "text", text: args.text, found: r.found, steps: r.steps, visited: r.visited },
          ...(r.found ? {} : { failure: { code: "ELEMENT_NOT_FOUND", message: `VoiceOver did not announce "${args.text}" within ${r.steps} steps` } }),
        };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_get_current_announcement",
    {
      title: "Get current announcement",
      description: "Returns VoiceOver's current last phrase without performing any action.",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { readOnlyHint: true },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "get_current_announcement", async (s) => {
        const ann = await vo.currentAnnouncement({ signal: call.signal });
        return { sessionId: s.id, method: "applescript", announcement: ann, ...(ann.text === null ? { failure: { code: ann.error?.code ?? "ANNOUNCEMENT_NOT_CAPTURED", message: ann.error?.message ?? "Announcement not captured" } } : {}) };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_read_current_element",
    {
      title: "Read current element",
      description: "Returns VoiceOver's `text under cursor` for the item under the VoiceOver cursor, and its last phrase.",
      inputSchema: { sessionId: sessionIdSchema },
      annotations: { readOnlyHint: true },
    },
    async (args, call) =>
      sessions.run(args.sessionId, call.principal.id, "read_current_element", async (s) => {
        const t0 = Date.now();
        const text = await vo.textUnderCursor({ signal: call.signal });
        const last = await vo.currentAnnouncement({ signal: call.signal });
        return {
          sessionId: s.id,
          method: "applescript",
          announcement: { text, changed: false, source: "voiceover-text-under-cursor", capturedAt: new Date().toISOString(), waitedMs: Date.now() - t0 },
          data: { textUnderCursor: text, lastPhrase: last.text },
        };
      }, call.signal),
  );

  defineTool(
    server,
    ctx,
    "voiceover_get_announcement_history",
    {
      title: "Get announcement history",
      description:
        "Returns the announcements this server captured for this session, oldest first. VoiceOver has no API for its full speech history, so phrases spoken between tool calls (e.g. live-region updates) appear only if captured.",
      inputSchema: { sessionId: sessionIdSchema, limit: z.number().int().min(1).max(1000).default(100) },
      annotations: { readOnlyHint: true },
    },
    async (args, call) => {
      const s = sessions.get(args.sessionId, call.principal.id);
      const entries = s.history.slice(-args.limit);
      return {
        sessionId: s.id,
        method: "none",
        data: { total: s.history.length, entries },
        limitations: ["History contains only announcements captured by this server after each action."],
      };
    },
  );
}
