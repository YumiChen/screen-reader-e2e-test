import { randomUUID } from "node:crypto";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import type { OAuthTokenVerifier } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { hostGuard, originGuard } from "../security/guards.js";
import { principalFromAuth } from "../security/principal.js";
import { RateLimiter } from "../security/rateLimit.js";
import type { AuditLog, Logger } from "../utils/logger.js";

export interface HttpOptions {
  basePath: string;
  publicUrl?: string;
  authMode: "token" | "oauth" | "none";
  verifier?: OAuthTokenVerifier;
  oauth?: { issuer: string; requiredScopes: string[] };
  trustProxy: string;
  allowedHosts?: string[];
  allowedOrigins: string[];
  rateLimitPerMinute: number;
  authFailureLimitPerMinute: number;
  maxMcpSessionsPerClient: number;
  mcpSessionIdleMs: number;
  createServer: () => McpServer;
  logger: Logger;
  audit: AuditLog;
  version: string;
}

interface McpSessionEntry {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  owner: string;
  lastSeen: number;
}

export interface HttpApp {
  app: Express;
  close(): Promise<void>;
  mcpSessionCount(): number;
}

export function createHttpApp(opts: HttpOptions): HttpApp {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", opts.trustProxy === "false" ? false : opts.trustProxy === "true" ? true : opts.trustProxy);

  const mcpSessions = new Map<string, McpSessionEntry>();
  const callLimiter = new RateLimiter(opts.rateLimitPerMinute);
  const authFailLimiter = new RateLimiter(opts.authFailureLimitPerMinute);

  app.use(hostGuard(opts.allowedHosts));
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Unauthenticated liveness: no environment details.
  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok", service: "voiceover-mcp-server", version: opts.version });
  });

  // RFC 9728 Protected Resource Metadata (OAuth mode), as required by the MCP auth spec.
  let resourceMetadataUrl: string | undefined;
  if (opts.authMode === "oauth" && opts.publicUrl && opts.oauth) {
    const resource = new URL(opts.basePath, opts.publicUrl).href;
    const metaPath = `/.well-known/oauth-protected-resource${opts.basePath}`;
    resourceMetadataUrl = new URL(metaPath, opts.publicUrl).href;
    const doc = {
      resource,
      authorization_servers: [opts.oauth.issuer],
      scopes_supported: opts.oauth.requiredScopes,
      bearer_methods_supported: ["header"],
      resource_name: "VoiceOver MCP Server",
    };
    app.get(metaPath, (_req, res) => res.json(doc));
    app.get("/.well-known/oauth-protected-resource", (_req, res) => res.json(doc));
  }

  const router = express.Router();
  router.use(originGuard(opts.allowedOrigins));

  // Throttle repeated auth failures per IP before the verifier runs.
  router.use((req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip ?? "unknown";
    if (!authFailLimiter.peek(`fail:${ip}`)) {
      opts.audit.record({ event: "rate_limited", ip, reason: "auth failures" });
      res.setHeader("Retry-After", String(authFailLimiter.retryAfterSeconds(`fail:${ip}`)));
      res.status(429).json({ error: "too_many_requests", error_description: "Too many failed authentication attempts" });
      return;
    }
    res.on("finish", () => {
      if (res.statusCode === 401 || res.statusCode === 403) {
        opts.audit.record({ event: "auth_failure", ip, reason: String(res.statusCode) });
        authFailLimiter.take(`fail:${ip}`);
      }
    });
    next();
  });

  if (opts.authMode !== "none") {
    if (!opts.verifier) throw new Error("verifier required");
    router.use(
      requireBearerAuth({
        verifier: opts.verifier,
        requiredScopes: opts.authMode === "oauth" ? (opts.oauth?.requiredScopes ?? []) : [],
        ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}),
        ...(opts.authMode === "oauth" && opts.publicUrl ? { expectedResource: new URL(opts.basePath, opts.publicUrl) } : {}),
      }),
    );
  }

  // Per-principal rate limit (post-auth).
  router.use((req: Request, res: Response, next: NextFunction) => {
    const key = principalFromAuth(req.auth)?.id ?? `ip:${req.ip}`;
    if (!callLimiter.take(key)) {
      opts.audit.record({ event: "rate_limited", principal: key });
      res.setHeader("Retry-After", String(callLimiter.retryAfterSeconds(key)));
      res.status(429).json({ jsonrpc: "2.0", error: { code: -32000, message: "Rate limit exceeded" }, id: null });
      return;
    }
    next();
  });

  router.use(express.json({ limit: "256kb" }));

  const ownerOf = (req: Request) => principalFromAuth(req.auth)?.id ?? "anonymous-local";

  const lookup = (req: Request, res: Response): McpSessionEntry | null => {
    const sid = req.headers["mcp-session-id"];
    if (typeof sid !== "string") {
      res.status(400).json({ jsonrpc: "2.0", error: { code: -32000, message: "Missing Mcp-Session-Id" }, id: null });
      return null;
    }
    const entry = mcpSessions.get(sid);
    // Sessions are bound to the principal that created them.
    if (!entry || entry.owner !== ownerOf(req)) {
      if (entry) opts.audit.record({ event: "mcp_session_rejected", principal: ownerOf(req), reason: "owner mismatch" });
      res.status(404).json({ jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null });
      return null;
    }
    entry.lastSeen = Date.now();
    return entry;
  };

  router.post("/", async (req: Request, res: Response) => {
    try {
      if (req.headers["mcp-session-id"]) {
        const entry = lookup(req, res);
        if (!entry) return;
        await entry.transport.handleRequest(req, res, req.body);
        return;
      }
      if (!isInitializeRequest(req.body)) {
        res.status(400).json({ jsonrpc: "2.0", error: { code: -32000, message: "Bad Request: no session and not an initialize request" }, id: null });
        return;
      }
      const owner = ownerOf(req);
      const owned = [...mcpSessions.values()].filter((e) => e.owner === owner);
      if (owned.length >= opts.maxMcpSessionsPerClient) {
        // Evict the least recently used session of this principal.
        const lru = owned.sort((a, b) => a.lastSeen - b.lastSeen)[0]!;
        await lru.transport.close().catch(() => undefined);
      }
      const server = opts.createServer();
      const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          mcpSessions.set(sid, { transport, server, owner, lastSeen: Date.now() });
          opts.logger.info("mcp session initialised", { mcpSessionId: sid, principal: owner });
        },
      });
      transport.onclose = () => {
        if (transport.sessionId) mcpSessions.delete(transport.sessionId);
        void server.close().catch(() => undefined);
      };
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (e) {
      opts.logger.error("mcp request failed", { err: e });
      if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  });

  const passthrough = async (req: Request, res: Response) => {
    const entry = lookup(req, res);
    if (!entry) return;
    await entry.transport.handleRequest(req, res);
  };
  router.get("/", passthrough);
  router.delete("/", passthrough);

  app.use(opts.basePath, router);

  app.use((_req, res) => res.status(404).json({ error: "not_found" }));

  const sweep = setInterval(() => {
    const t = Date.now();
    for (const [sid, e] of mcpSessions) {
      if (t - e.lastSeen > opts.mcpSessionIdleMs) {
        opts.logger.info("mcp session idle; closing", { mcpSessionId: sid });
        void e.transport.close().catch(() => undefined);
        mcpSessions.delete(sid);
      }
    }
  }, 30_000);
  sweep.unref();

  return {
    app,
    mcpSessionCount: () => mcpSessions.size,
    async close() {
      clearInterval(sweep);
      for (const e of mcpSessions.values()) await e.transport.close().catch(() => undefined);
      mcpSessions.clear();
    },
  };
}
