import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");
const list = z
  .string()
  .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean));
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

export const ConfigSchema = z
  .object({
    MCP_HOST: z.string().default("127.0.0.1"),
    MCP_PORT: int(1, 65535).default(3000),
    MCP_BASE_PATH: z
      .string()
      .regex(/^\/[A-Za-z0-9/_-]*$/, "must start with / and contain only URL-safe characters")
      .default("/mcp"),
    /** Public URL clients use (needed for OAuth audience + resource metadata). */
    MCP_PUBLIC_URL: z.string().url().optional(),

    MCP_AUTH_MODE: z.enum(["token", "oauth", "none"]).default("token"),
    /** Single token (client id "default"). */
    MCP_API_TOKEN: z.string().optional(),
    /** Multiple clients: "ci:tok1,alice:tok2". */
    MCP_API_TOKENS: z.string().optional(),

    OAUTH_ISSUER: z.string().url().optional(),
    OAUTH_JWKS_URL: z.string().url().optional(),
    OAUTH_AUDIENCE: z.string().optional(),
    OAUTH_REQUIRED_SCOPES: list.default(["voiceover:use"]),

    TLS_CERT_FILE: z.string().optional(),
    TLS_KEY_FILE: z.string().optional(),
    TRUST_PROXY: z.string().default("loopback"),
    MCP_ALLOWED_HOSTS: list.optional(),
    MCP_ALLOWED_ORIGINS: list.default([]),

    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    AUDIT_LOG_FILE: z.string().optional(),

    MAX_CONCURRENT_SESSIONS: int(1, 64).default(1),
    SESSION_QUEUE_TIMEOUT_MS: int(0, 600_000).default(30_000),
    MAX_QUEUE_LENGTH: int(0, 100).default(5),
    SESSION_IDLE_TIMEOUT_MS: int(10_000, 86_400_000).default(600_000),
    COMMAND_TIMEOUT_MS: int(1_000, 300_000).default(15_000),
    VOICEOVER_START_TIMEOUT_MS: int(5_000, 120_000).default(30_000),
    MAX_HISTORY_ENTRIES: int(10, 10_000).default(500),
    MAX_MCP_SESSIONS_PER_CLIENT: int(1, 100).default(5),

    RATE_LIMIT_PER_MINUTE: int(1, 10_000).default(120),
    AUTH_FAILURE_LIMIT_PER_MINUTE: int(1, 1_000).default(20),

    /** Restrict which hosts Safari may open (comma-separated, supports *.suffix). */
    ALLOWED_URL_HOSTS: list.default([]),
  })
  .superRefine((c, ctx) => {
    if (c.MCP_AUTH_MODE === "none" && !LOOPBACK.has(c.MCP_HOST)) {
      ctx.addIssue({ code: "custom", path: ["MCP_AUTH_MODE"], message: "MCP_AUTH_MODE=none is only allowed when MCP_HOST is a loopback address" });
    }
    if (c.MCP_AUTH_MODE === "token" && !c.MCP_API_TOKEN && !c.MCP_API_TOKENS) {
      ctx.addIssue({ code: "custom", path: ["MCP_API_TOKEN"], message: "token auth requires MCP_API_TOKEN or MCP_API_TOKENS" });
    }
    if (c.MCP_AUTH_MODE === "oauth") {
      for (const k of ["OAUTH_ISSUER", "MCP_PUBLIC_URL"] as const) {
        if (!c[k]) ctx.addIssue({ code: "custom", path: [k], message: `${k} is required for oauth mode` });
      }
    }
    if (Boolean(c.TLS_CERT_FILE) !== Boolean(c.TLS_KEY_FILE)) {
      ctx.addIssue({ code: "custom", path: ["TLS_CERT_FILE"], message: "TLS_CERT_FILE and TLS_KEY_FILE must be set together" });
    }
  });

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = ConfigSchema.safeParse(cleaned);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid configuration:\n${msg}`);
  }
  return parsed.data;
}

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host);
}
