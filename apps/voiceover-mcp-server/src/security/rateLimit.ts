/** Fixed-window-free token bucket, keyed by principal or IP. In-memory (one worker). */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; updated: number }>();
  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns true if allowed. */
  take(key: string, cost = 1): boolean {
    const t = this.now();
    const capacity = this.perMinute;
    const b = this.buckets.get(key) ?? { tokens: capacity, updated: t };
    b.tokens = Math.min(capacity, b.tokens + ((t - b.updated) / 60_000) * capacity);
    b.updated = t;
    const ok = b.tokens >= cost;
    if (ok) b.tokens -= cost;
    this.buckets.set(key, b);
    if (this.buckets.size > 10_000) this.prune(t);
    return ok;
  }

  /** True if at least one token is available (does not consume). */
  peek(key: string): boolean {
    const b = this.buckets.get(key);
    if (!b) return true;
    const tokens = Math.min(this.perMinute, b.tokens + ((this.now() - b.updated) / 60_000) * this.perMinute);
    return tokens >= 1;
  }

  retryAfterSeconds(key: string): number {
    const b = this.buckets.get(key);
    if (!b) return 0;
    return Math.max(1, Math.ceil(((1 - b.tokens) / this.perMinute) * 60));
  }

  private prune(t: number) {
    for (const [k, b] of this.buckets) if (t - b.updated > 120_000) this.buckets.delete(k);
  }
}
