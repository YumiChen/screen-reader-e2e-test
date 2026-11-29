#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { isLoopback, loadConfig, type Config } from "./config.js";
import { JwtAccessTokenVerifier } from "./security/oauth.js";
import { StaticTokenVerifier, parseTokenConfig } from "./security/tokens.js";
import { createMcpServer, SERVER_VERSION } from "./server.js";
import { createMacBackend, type VoiceOverBackend } from "./services/backend.js";
import { SessionManager } from "./sessions/sessionManager.js";
import { createHttpApp } from "./transport/http.js";
import { createAuditLog, createLogger, type Logger } from "./utils/logger.js";
import type { ToolContext } from "./tools/index.js";

export function buildApp(config: Config, deps: { backend: VoiceOverBackend; logger: Logger }) {
  const { backend, logger } = deps;
  const audit = createAuditLog(logger, config.AUDIT_LOG_FILE);

  const sessions = new SessionManager({
    maxConcurrent: config.MAX_CONCURRENT_SESSIONS,
    queueTimeoutMs: config.SESSION_QUEUE_TIMEOUT_MS,
    maxQueueLength: config.MAX_QUEUE_LENGTH,
    idleTimeoutMs: config.SESSION_IDLE_TIMEOUT_MS,
    maxHistory: config.MAX_HISTORY_ENTRIES,
    maxCommandTimeoutMs: config.COMMAND_TIMEOUT_MS,
    defaultConfig: { settleTimeoutMs: 2_000, stableMs: 350, commandTimeoutMs: config.COMMAND_TIMEOUT_MS, stopVoiceOverOnClose: true },
    logger,
    onCleanup: async (s) => {
      if (s.startedVoiceOver && s.config.stopVoiceOverOnClose) {
        logger.info("stopping VoiceOver started by session", { sessionId: s.id });
        await backend.voiceOver.stop().catch((e) => logger.warn("failed to stop VoiceOver during cleanup", { err: e }));
      }
    },
  });

  const ctx: ToolContext = {
    sessions,
    backend,
    audit,
    logger,
    version: SERVER_VERSION,
    anonymousPrincipal: config.MCP_AUTH_MODE === "none" ? { id: "anonymous-local", clientId: "anonymous-local", scopes: [] } : null,
  };

  const verifier =
    config.MCP_AUTH_MODE === "token"
      ? new StaticTokenVerifier(parseTokenConfig(config.MCP_API_TOKEN, config.MCP_API_TOKENS))
      : config.MCP_AUTH_MODE === "oauth"
        ? new JwtAccessTokenVerifier({
            issuer: config.OAUTH_ISSUER!,
            audience: config.OAUTH_AUDIENCE ?? new URL(config.MCP_BASE_PATH, config.MCP_PUBLIC_URL!).href,
            ...(config.OAUTH_JWKS_URL ? { jwksUrl: config.OAUTH_JWKS_URL } : {}),
          })
        : undefined;

  const http = createHttpApp({
    basePath: config.MCP_BASE_PATH,
    ...(config.MCP_PUBLIC_URL ? { publicUrl: config.MCP_PUBLIC_URL } : {}),
    authMode: config.MCP_AUTH_MODE,
    ...(verifier ? { verifier } : {}),
    ...(config.MCP_AUTH_MODE === "oauth" ? { oauth: { issuer: config.OAUTH_ISSUER!, requiredScopes: config.OAUTH_REQUIRED_SCOPES } } : {}),
    trustProxy: config.TRUST_PROXY,
    ...(config.MCP_ALLOWED_HOSTS ? { allowedHosts: config.MCP_ALLOWED_HOSTS } : isLoopback(config.MCP_HOST) ? { allowedHosts: ["localhost", "127.0.0.1", "[::1]"] } : {}),
    allowedOrigins: config.MCP_ALLOWED_ORIGINS,
    rateLimitPerMinute: config.RATE_LIMIT_PER_MINUTE,
    authFailureLimitPerMinute: config.AUTH_FAILURE_LIMIT_PER_MINUTE,
    maxMcpSessionsPerClient: config.MAX_MCP_SESSIONS_PER_CLIENT,
    mcpSessionIdleMs: Math.max(config.SESSION_IDLE_TIMEOUT_MS, 300_000),
    createServer: () => createMcpServer(ctx),
    logger,
    audit,
    version: SERVER_VERSION,
  });

  return { http, sessions, ctx };
}

async function main() {
  let config: Config;
  try {
    config = loadConfig();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(78); // EX_CONFIG
  }
  const logger = createLogger(config.LOG_LEVEL, { service: "voiceover-mcp-server" });
  if (process.platform !== "darwin") {
    logger.error("voiceover-mcp-server must run on macOS (VoiceOver is not available on this platform)", { platform: process.platform });
    process.exit(1);
  }
  if (!isLoopback(config.MCP_HOST) && !config.TLS_CERT_FILE) {
    logger.warn("Listening on a non-loopback address without TLS. Put an HTTPS reverse proxy or tunnel in front; never expose plain HTTP publicly.", { host: config.MCP_HOST });
  }

  const backend = createMacBackend({ commandTimeoutMs: config.COMMAND_TIMEOUT_MS, startTimeoutMs: config.VOICEOVER_START_TIMEOUT_MS, allowedHosts: config.ALLOWED_URL_HOSTS });
  const { http, sessions } = buildApp(config, { backend, logger });
  sessions.startSweeper();

  const server = config.TLS_CERT_FILE
    ? createHttpsServer({ cert: readFileSync(config.TLS_CERT_FILE), key: readFileSync(config.TLS_KEY_FILE!) }, http.app)
    : createHttpServer(http.app);
  server.requestTimeout = 0; // SSE streams are long-lived; per-command timeouts apply instead.
  server.listen(config.MCP_PORT, config.MCP_HOST, () => {
    logger.info("listening", {
      url: `${config.TLS_CERT_FILE ? "https" : "http"}://${config.MCP_HOST}:${config.MCP_PORT}${config.MCP_BASE_PATH}`,
      authMode: config.MCP_AUTH_MODE,
      publicUrl: config.MCP_PUBLIC_URL,
    });
  });

  const shutdown = async (signal: string) => {
    logger.info("shutting down", { signal });
    server.close();
    await http.close();
    await sessions.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

function isEntrypoint(): boolean {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}
if (isEntrypoint()) void main();
