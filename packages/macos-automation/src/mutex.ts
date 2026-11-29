import { AutomationError, ErrorCode } from "./errors.js";

/**
 * FIFO async mutex. Serialises every command that touches the shared desktop
 * so concurrent callers can't interleave VoiceOver moves and reads.
 */
export class Mutex {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  get queueLength(): number {
    return this.pending;
  }

  async runExclusive<T>(fn: () => Promise<T>, opts: { signal?: AbortSignal; waitTimeoutMs?: number } = {}): Promise<T> {
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    const prev = this.tail;
    this.tail = prev.then(() => mine);
    this.pending++;

    try {
      await waitFor(prev, opts);
    } catch (e) {
      // Give up our slot without blocking those behind us.
      this.pending--;
      prev.then(release, release);
      throw e;
    }
    this.pending--;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

function waitFor(p: Promise<void>, { signal, waitTimeoutMs }: { signal?: AbortSignal; waitTimeoutMs?: number }): Promise<void> {
  if (!signal && waitTimeoutMs === undefined) return p;
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AutomationError(ErrorCode.CANCELLED, "Cancelled while waiting for the desktop"));
      return;
    }
    const timer =
      waitTimeoutMs !== undefined
        ? setTimeout(() => {
            cleanup();
            reject(new AutomationError(ErrorCode.TIMEOUT, `Timed out after ${waitTimeoutMs} ms waiting for the desktop`));
          }, waitTimeoutMs)
        : undefined;
    const onAbort = () => {
      cleanup();
      reject(new AutomationError(ErrorCode.CANCELLED, "Cancelled while waiting for the desktop"));
    };
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    p.then(() => {
      cleanup();
      resolve();
    });
  });
}

export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(new AutomationError(ErrorCode.CANCELLED, "Cancelled"));
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        reject(new AutomationError(ErrorCode.CANCELLED, "Cancelled"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    }),
};
