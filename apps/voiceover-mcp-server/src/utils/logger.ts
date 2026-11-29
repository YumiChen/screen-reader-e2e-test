import { appendFileSync } from "node:fs";

export type LogLevel = "debug" | "info" | "warn" | "error";
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const REDACT = /^(authorization|token|password|secret|apiKey|api_key|access_token|cookie)$/i;

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void;
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
  error(msg: string, fields?: Record<string, unknown>): void;
  child(fields: Record<string, unknown>): Logger;
}

function redact(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object") return value;
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, REDACT.test(k) ? "[REDACTED]" : redact(v, depth + 1)]));
}

/** Structured JSON logger writing one object per line. */
export function createLogger(level: LogLevel = "info", base: Record<string, unknown> = {}, sink: (line: string) => void = (l) => process.stdout.write(l + "\n")): Logger {
  const emit = (lvl: LogLevel, msg: string, fields?: Record<string, unknown>) => {
    if (ORDER[lvl] < ORDER[level]) return;
    sink(JSON.stringify({ ts: new Date().toISOString(), level: lvl, msg, ...(redact({ ...base, ...fields }) as object) }));
  };
  return {
    debug: (m, f) => emit("debug", m, f),
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
    child: (fields) => createLogger(level, { ...base, ...fields }, sink),
  };
}

export interface AuditEvent {
  event: "tool_call" | "auth_failure" | "rate_limited" | "session_created" | "session_closed" | "mcp_session_rejected";
  principal?: string;
  clientId?: string;
  tool?: string;
  sessionId?: string | null;
  success?: boolean;
  errorCode?: string;
  durationMs?: number;
  ip?: string;
  reason?: string;
}

export interface AuditLog {
  record(e: AuditEvent): void;
}

export function createAuditLog(logger: Logger, file?: string): AuditLog {
  return {
    record(e) {
      const entry = { ts: new Date().toISOString(), type: "audit", ...e };
      logger.info("audit", { audit: entry });
      if (file) {
        try {
          appendFileSync(file, JSON.stringify(entry) + "\n", { mode: 0o600 });
        } catch (err) {
          logger.error("failed to write audit log", { err });
        }
      }
    },
  };
}
