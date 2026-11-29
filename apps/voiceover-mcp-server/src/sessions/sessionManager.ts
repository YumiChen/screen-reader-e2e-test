import { randomUUID } from "node:crypto";
import { AutomationError, ErrorCode, Mutex } from "@voiceover-testing/macos-automation";
import type { Logger } from "../utils/logger.js";

export const SessionErrorCode = {
  SESSION_NOT_FOUND: "SESSION_NOT_FOUND",
  SESSION_CLOSED: "SESSION_CLOSED",
  DESKTOP_BUSY: "DESKTOP_BUSY",
  QUEUE_FULL: "QUEUE_FULL",
} as const;

export class SessionError extends Error {
  override readonly name = "SessionError";
  constructor(
    readonly code: (typeof SessionErrorCode)[keyof typeof SessionErrorCode],
    message: string,
  ) {
    super(message);
  }
  toJSON() {
    return { code: this.code, message: this.message };
  }
}

export interface SessionConfig {
  /** Max wait for VoiceOver's phrase to change after an action. */
  settleTimeoutMs: number;
  /** Phrase must hold this long to count as complete. */
  stableMs: number;
  /** Per-command timeout (capped by server COMMAND_TIMEOUT_MS). */
  commandTimeoutMs: number;
  /** Quit VoiceOver on close if this session started it. */
  stopVoiceOverOnClose: boolean;
}

export interface HistoryEntry {
  timestamp: string;
  action: string;
  method: string;
  announcement: string | null;
  changed: boolean;
  source: string;
}

export type SessionState = "active" | "closing" | "closed";

export interface TestSession {
  id: string;
  name: string;
  owner: string;
  createdAt: string;
  lastActivityAt: number;
  state: SessionState;
  config: SessionConfig;
  startedVoiceOver: boolean;
  currentAction: string | null;
  commandCount: number;
  lastError: { code: string; message: string; at: string } | null;
  history: HistoryEntry[];
}

export interface SessionManagerOptions {
  maxConcurrent: number;
  queueTimeoutMs: number;
  maxQueueLength: number;
  idleTimeoutMs: number;
  maxHistory: number;
  defaultConfig: SessionConfig;
  maxCommandTimeoutMs: number;
  logger: Logger;
  /** Runs when a session ends (normal close, idle expiry, shutdown). */
  onCleanup?: (session: TestSession) => Promise<void>;
  now?: () => number;
}

interface Waiter {
  resolve: () => void;
  reject: (e: Error) => void;
  timer?: NodeJS.Timeout;
}

/**
 * Scheduler for one macOS desktop.
 *
 * - Lease: up to `maxConcurrent` (1 per desktop in v1) active sessions; later
 *   creators wait FIFO up to `queueTimeoutMs`.
 * - Every command runs under a single desktop mutex, so AppleScript never interleaves.
 * - Sessions belong to a principal; others see SESSION_NOT_FOUND.
 * - Idle sessions are cleaned up and their lease released.
 */
export class SessionManager {
  private readonly sessions = new Map<string, TestSession>();
  private readonly waiters: Waiter[] = [];
  private readonly desktop = new Mutex();
  private readonly now: () => number;
  private sweepTimer: NodeJS.Timeout | undefined;
  private activeCount = 0;

  constructor(private opts: SessionManagerOptions) {
    this.now = opts.now ?? Date.now;
    if (opts.maxConcurrent > 1) {
      opts.logger.warn("MAX_CONCURRENT_SESSIONS > 1 is not supported on a single desktop; clamping to 1", { requested: opts.maxConcurrent });
      this.opts = { ...opts, maxConcurrent: 1 };
    }
  }

  startSweeper(intervalMs = 15_000): void {
    this.sweepTimer = setInterval(() => void this.sweepIdle(), intervalMs);
    this.sweepTimer.unref();
  }

  async create(owner: string, name: string, overrides: Partial<SessionConfig> = {}, signal?: AbortSignal): Promise<TestSession> {
    await this.acquireLease(signal);
    const config: SessionConfig = { ...this.opts.defaultConfig, ...overrides };
    config.commandTimeoutMs = Math.min(config.commandTimeoutMs, this.opts.maxCommandTimeoutMs);
    const session: TestSession = {
      id: `vo-${randomUUID()}`,
      name,
      owner,
      createdAt: new Date(this.now()).toISOString(),
      lastActivityAt: this.now(),
      state: "active",
      config,
      startedVoiceOver: false,
      currentAction: null,
      commandCount: 0,
      lastError: null,
      history: [],
    };
    this.sessions.set(session.id, session);
    this.opts.logger.info("session created", { sessionId: session.id, owner });
    return session;
  }

  /** Ownership-checked lookup. Unknown and foreign sessions look the same. */
  get(id: string, owner: string): TestSession {
    const s = this.sessions.get(id);
    if (!s || s.owner !== owner) throw new SessionError(SessionErrorCode.SESSION_NOT_FOUND, "Session not found");
    return s;
  }

  /** Run a desktop command for a session, serialised with every other command. */
  async run<T>(id: string, owner: string, action: string, fn: (s: TestSession) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const s = this.get(id, owner);
    if (s.state !== "active") throw new SessionError(SessionErrorCode.SESSION_CLOSED, `Session is ${s.state}`);
    return this.desktop.runExclusive(
      async () => {
        if (s.state !== "active") throw new SessionError(SessionErrorCode.SESSION_CLOSED, `Session is ${s.state}`);
        s.currentAction = action;
        s.lastActivityAt = this.now();
        s.commandCount++;
        try {
          return await fn(s);
        } catch (e) {
          const code = (e as { code?: string }).code ?? "INTERNAL_ERROR";
          s.lastError = { code, message: e instanceof Error ? e.message : String(e), at: new Date(this.now()).toISOString() };
          throw e;
        } finally {
          s.currentAction = null;
          s.lastActivityAt = this.now();
        }
      },
      { waitTimeoutMs: s.config.commandTimeoutMs * 2, ...(signal ? { signal } : {}) },
    );
  }

  record(s: TestSession, entry: HistoryEntry): void {
    s.history.push(entry);
    if (s.history.length > this.opts.maxHistory) s.history.splice(0, s.history.length - this.opts.maxHistory);
  }

  async close(id: string, owner: string, reason = "client request"): Promise<TestSession> {
    const s = this.get(id, owner);
    await this.finish(s, reason);
    return s;
  }

  status(id: string, owner: string) {
    const s = this.get(id, owner);
    return {
      sessionId: s.id,
      name: s.name,
      state: s.state,
      createdAt: s.createdAt,
      lastActivityAt: new Date(s.lastActivityAt).toISOString(),
      idleExpiresAt: new Date(s.lastActivityAt + this.opts.idleTimeoutMs).toISOString(),
      currentAction: s.currentAction,
      commandCount: s.commandCount,
      historyLength: s.history.length,
      startedVoiceOver: s.startedVoiceOver,
      lastError: s.lastError,
      config: s.config,
      queuedSessions: this.waiters.length,
      queuedCommands: this.desktop.queueLength,
    };
  }

  stats() {
    return { active: this.activeCount, queued: this.waiters.length, maxConcurrent: this.opts.maxConcurrent };
  }

  async sweepIdle(): Promise<void> {
    const t = this.now();
    for (const s of [...this.sessions.values()]) {
      if (s.state === "active" && s.currentAction === null && t - s.lastActivityAt > this.opts.idleTimeoutMs) {
        this.opts.logger.info("session idle timeout", { sessionId: s.id });
        await this.finish(s, "idle timeout").catch((e) => this.opts.logger.error("idle cleanup failed", { err: e }));
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    for (const w of this.waiters.splice(0)) {
      if (w.timer) clearTimeout(w.timer);
      w.reject(new SessionError(SessionErrorCode.DESKTOP_BUSY, "Server shutting down"));
    }
    for (const s of [...this.sessions.values()]) await this.finish(s, "shutdown").catch(() => undefined);
  }

  // ------------------------------------------------------------------

  private async finish(s: TestSession, reason: string): Promise<void> {
    if (s.state !== "active") return;
    s.state = "closing";
    try {
      // Wait for any in-flight command, then clean up under the desktop lock.
      await this.desktop.runExclusive(async () => {
        if (this.opts.onCleanup) {
          try {
            await this.opts.onCleanup(s);
          } catch (e) {
            this.opts.logger.error("session cleanup failed", { sessionId: s.id, err: e });
          }
        }
      });
    } finally {
      s.state = "closed";
      this.sessions.delete(s.id);
      this.releaseLease();
      this.opts.logger.info("session closed", { sessionId: s.id, reason });
    }
  }

  private acquireLease(signal?: AbortSignal): Promise<void> {
    if (this.activeCount < this.opts.maxConcurrent) {
      this.activeCount++;
      return Promise.resolve();
    }
    if (this.opts.queueTimeoutMs === 0) {
      return Promise.reject(new SessionError(SessionErrorCode.DESKTOP_BUSY, "The VoiceOver desktop is in use by another session"));
    }
    if (this.waiters.length >= this.opts.maxQueueLength) {
      return Promise.reject(new SessionError(SessionErrorCode.QUEUE_FULL, "Too many sessions are waiting for the VoiceOver desktop"));
    }
    return new Promise<void>((resolve, reject) => {
      const w: Waiter = { resolve, reject };
      const remove = () => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) this.waiters.splice(i, 1);
      };
      w.timer = setTimeout(() => {
        remove();
        reject(new SessionError(SessionErrorCode.DESKTOP_BUSY, `The VoiceOver desktop stayed busy for ${this.opts.queueTimeoutMs} ms`));
      }, this.opts.queueTimeoutMs);
      signal?.addEventListener(
        "abort",
        () => {
          if (w.timer) clearTimeout(w.timer);
          remove();
          reject(new AutomationError(ErrorCode.CANCELLED, "Cancelled while waiting for the desktop"));
        },
        { once: true },
      );
      this.waiters.push(w);
    });
  }

  private releaseLease(): void {
    const next = this.waiters.shift();
    if (next) {
      if (next.timer) clearTimeout(next.timer);
      next.resolve(); // lease passes directly to the next waiter
    } else {
      this.activeCount = Math.max(0, this.activeCount - 1);
    }
  }
}
