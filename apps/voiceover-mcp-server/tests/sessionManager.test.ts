import { describe, expect, it, vi } from "vitest";
import { SessionManager } from "../src/sessions/sessionManager.js";
import { createLogger } from "../src/utils/logger.js";

const make = (over: Partial<ConstructorParameters<typeof SessionManager>[0]> = {}) =>
  new SessionManager({
    maxConcurrent: 1,
    queueTimeoutMs: 200,
    maxQueueLength: 2,
    idleTimeoutMs: 60_000,
    maxHistory: 3,
    maxCommandTimeoutMs: 10_000,
    defaultConfig: { settleTimeoutMs: 1000, stableMs: 100, commandTimeoutMs: 5_000, stopVoiceOverOnClose: true },
    logger: createLogger("error"),
    ...over,
  });

describe("SessionManager", () => {
  it("hands the desktop lease to the next queued creator on close", async () => {
    const m = make();
    const a = await m.create("alice", "a");
    const pending = m.create("bob", "b");
    await m.close(a.id, "alice");
    const b = await pending;
    expect(b.owner).toBe("bob");
    expect(m.stats().active).toBe(1);
  });

  it("times out queued creators with DESKTOP_BUSY and enforces queue length", async () => {
    const m = make({ queueTimeoutMs: 30, maxQueueLength: 1 });
    await m.create("alice", "a");
    const p1 = m.create("bob", "b");
    await expect(m.create("carol", "c")).rejects.toMatchObject({ code: "QUEUE_FULL" });
    await expect(p1).rejects.toMatchObject({ code: "DESKTOP_BUSY" });
  });

  it("hides foreign sessions", async () => {
    const m = make();
    const a = await m.create("alice", "a");
    expect(() => m.get(a.id, "mallory")).toThrow(/not found/i);
    await expect(m.run(a.id, "mallory", "x", async () => 1)).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
  });

  it("serialises commands across sessions", async () => {
    const m = make({ maxConcurrent: 1 });
    const a = await m.create("alice", "a");
    const order: number[] = [];
    await Promise.all([
      m.run(a.id, "alice", "one", async () => { await new Promise((r) => setTimeout(r, 20)); order.push(1); }),
      m.run(a.id, "alice", "two", async () => { order.push(2); }),
    ]);
    expect(order).toEqual([1, 2]);
  });

  it("records last error and caps history", async () => {
    const m = make();
    const a = await m.create("alice", "a");
    await expect(m.run(a.id, "alice", "boom", async () => { throw Object.assign(new Error("bad"), { code: "TIMEOUT" }); })).rejects.toThrow();
    expect(m.status(a.id, "alice").lastError).toMatchObject({ code: "TIMEOUT" });
    for (let i = 0; i < 5; i++) m.record(a, { timestamp: "t", action: `a${i}`, method: "applescript", announcement: "x", changed: true, source: "voiceover-last-phrase" });
    expect(a.history.map((h) => h.action)).toEqual(["a2", "a3", "a4"]);
  });

  it("expires idle sessions, runs cleanup and frees the lease", async () => {
    let now = 1_000;
    const onCleanup = vi.fn(async () => undefined);
    const m = make({ now: () => now, onCleanup });
    const a = await m.create("alice", "a");
    now += 61_000;
    await m.sweepIdle();
    expect(onCleanup).toHaveBeenCalledOnce();
    expect(() => m.get(a.id, "alice")).toThrow();
    expect(m.stats().active).toBe(0);
  });

  it("clamps maxConcurrent to 1 per desktop", () => {
    expect(make({ maxConcurrent: 4 }).stats().maxConcurrent).toBe(1);
  });

  it("caps per-session command timeout at the server maximum", async () => {
    const m = make();
    const s = await m.create("alice", "a", { commandTimeoutMs: 999_999 });
    expect(s.config.commandTimeoutMs).toBe(10_000);
  });

  it("refuses commands on closed sessions", async () => {
    const m = make();
    const a = await m.create("alice", "a");
    await m.close(a.id, "alice");
    await expect(m.run(a.id, "alice", "x", async () => 1)).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
  });
});
