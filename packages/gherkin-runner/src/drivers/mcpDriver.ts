import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { DriverEnvironment, FindResult, FindType, HealthResult, StepAnnouncement, VoiceOverDriver } from "../driver.js";

interface Envelope {
  success: boolean;
  sessionId: string | null;
  action: string;
  announcement: string | null;
  announcementDetail?: { changed: boolean };
  method?: string;
  data?: Record<string, any>;
  limitations?: string[];
  error?: { code: string; message: string; remediation?: string };
}

export interface McpDriverOptions {
  url: string;
  /** Bearer token; read from env by the CLI, never from feature files. */
  token?: string;
  clientName?: string;
}

/** Runs scenarios against a remote voiceover-mcp-server. */
export class McpDriver implements VoiceOverDriver {
  readonly kind = "mcp" as const;
  private client: Client | null = null;
  private sessionId: string | null = null;

  constructor(private readonly opts: McpDriverOptions) {}

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    const client = new Client({ name: this.opts.clientName ?? "vo-gherkin", version: "0.1.0" });
    const headers: Record<string, string> = this.opts.token ? { Authorization: `Bearer ${this.opts.token}` } : {};
    await client.connect(new StreamableHTTPClientTransport(new URL(this.opts.url), { requestInit: { headers } }));
    this.client = client;
    return client;
  }

  private static readonly SESSIONLESS = new Set(["voiceover_health_check", "voiceover_create_session"]);

  private async call(name: string, args: Record<string, unknown> = {}): Promise<Envelope> {
    const client = await this.connect();
    const withSession = this.sessionId && !McpDriver.SESSIONLESS.has(name) ? { sessionId: this.sessionId, ...args } : args;
    const res = await client.callTool({ name, arguments: withSession }, undefined, { timeout: 180_000 });
    const sc = res.structuredContent as Envelope | undefined;
    if (sc) return sc;
    const text = Array.isArray(res.content) ? res.content.map((c: any) => c.text ?? "").join(" ") : "";
    return { success: false, sessionId: this.sessionId, action: name, announcement: null, error: { code: "TOOL_ERROR", message: text || "Tool call failed" } };
  }

  private toAnnouncement(e: Envelope): StepAnnouncement {
    return {
      text: e.announcement,
      changed: e.announcementDetail?.changed ?? false,
      action: e.action,
      ...(e.method ? { method: e.method } : {}),
      ...(e.limitations ? { limitations: e.limitations } : {}),
      ...(!e.success && e.error ? { error: { code: e.error.code, message: e.error.message } } : {}),
    };
  }

  async healthCheck(): Promise<HealthResult> {
    const e = await this.call("voiceover_health_check", { probePermissions: true });
    if (!e.success) return { ready: false, failures: [`${e.error?.code}: ${e.error?.message}`] };
    const checks = (e.data?.["checks"] ?? []) as { status: string; title: string; detail: string; remediation?: string }[];
    // A skipped VoiceOver probe is fine here (VoiceOver may not be running yet).
    const failures = checks.filter((c) => c.status === "fail").map((c) => `${c.title}: ${c.remediation ?? c.detail}`);
    return { ready: e.data?.["ready"] === true, failures };
  }

  async openSession(name: string): Promise<void> {
    const e = await this.call("voiceover_create_session", { name: name.replace(/[^\p{L}\p{N} ._:/-]/gu, "-").slice(0, 120) });
    if (!e.success || !e.sessionId) throw new Error(`Could not create session: ${e.error?.code} ${e.error?.message}`);
    this.sessionId = e.sessionId;
  }

  async closeSession(): Promise<void> {
    if (this.sessionId) await this.call("voiceover_close_session");
    this.sessionId = null;
    await this.client?.close();
    this.client = null;
  }

  async startVoiceOver() {
    return this.toAnnouncement(await this.call("voiceover_start"));
  }
  async openUrl(url: string, opts: { moveToWebContent: boolean }) {
    return this.toAnnouncement(await this.call("voiceover_open_url", { url, moveToWebContent: opts.moveToWebContent }));
  }
  async moveToWebContent() {
    return this.toAnnouncement(await this.call("voiceover_move_to_web_content"));
  }
  async move(kind: "next" | "previous" | "first" | "last") {
    return this.toAnnouncement(await this.call(`voiceover_move_${kind}`));
  }
  async activate() {
    return this.toAnnouncement(await this.call("voiceover_activate"));
  }
  async interact() {
    return this.toAnnouncement(await this.call("voiceover_interact"));
  }
  async stopInteracting() {
    return this.toAnnouncement(await this.call("voiceover_stop_interacting"));
  }
  async currentAnnouncement() {
    return this.toAnnouncement(await this.call("voiceover_get_current_announcement"));
  }

  private toFind(e: Envelope): FindResult {
    const notFound = !e.success && e.error?.code === "ELEMENT_NOT_FOUND";
    const a = this.toAnnouncement(notFound ? { ...e, success: true } : e);
    return { ...a, found: e.success, steps: Number(e.data?.["steps"] ?? 1), visited: (e.data?.["visited"] as string[]) ?? (e.announcement ? [e.announcement] : []) };
  }

  async find(type: FindType, direction: "next" | "previous") {
    return this.toFind(await this.call("voiceover_find_element", { by: "type", type, direction }));
  }
  async findByText(text: string, opts: { maxSteps: number; type?: FindType; direction?: "next" | "previous" }) {
    return this.toFind(
      await this.call("voiceover_find_element", { by: "text", text, maxSteps: Math.min(opts.maxSteps, 200), direction: opts.direction ?? "next", ...(opts.type ? { type: opts.type } : {}) }),
    );
  }

  async environment(): Promise<DriverEnvironment> {
    const h = await this.call("voiceover_health_check", { probePermissions: false });
    const settings = this.sessionId ? await this.call("voiceover_get_settings") : null;
    const env = (h.data?.["environment"] ?? {}) as Record<string, any>;
    return {
      os: "macOS",
      osVersion: env["macosVersion"] ?? null,
      screenReader: "VoiceOver",
      voiceOverVersion: env["voiceOverVersion"] ?? null,
      browser: "Safari",
      browserVersion: env["safariVersion"] ?? null,
      voiceOverSettings: (settings?.data?.["settings"] as Record<string, unknown>) ?? null,
      driver: "mcp",
      server: new URL(this.opts.url).origin,
    };
  }
}
