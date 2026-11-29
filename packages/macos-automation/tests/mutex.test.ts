import { describe, expect, it } from "vitest";
import { Mutex } from "../src/mutex.js";
import { ErrorCode } from "../src/errors.js";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Mutex", () => {
  it("serialises overlapping work in FIFO order", async () => {
    const m = new Mutex();
    const log: string[] = [];
    const job = (name: string, ms: number) =>
      m.runExclusive(async () => {
        log.push(`start ${name}`);
        await tick(ms);
        log.push(`end ${name}`);
      });
    await Promise.all([job("a", 20), job("b", 1), job("c", 1)]);
    expect(log).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
  });
  it("times out waiters without blocking later ones", async () => {
    const m = new Mutex();
    const long = m.runExclusive(() => tick(50));
    await expect(m.runExclusive(async () => "x", { waitTimeoutMs: 5 })).rejects.toMatchObject({ code: ErrorCode.TIMEOUT });
    await long;
    await expect(m.runExclusive(async () => "y")).resolves.toBe("y");
  });
  it("releases after the holder throws", async () => {
    const m = new Mutex();
    await expect(m.runExclusive(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(m.runExclusive(async () => 1)).resolves.toBe(1);
  });
  it("can be cancelled while waiting", async () => {
    const m = new Mutex();
    const ac = new AbortController();
    const long = m.runExclusive(() => tick(30));
    const p = m.runExclusive(async () => 1, { signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: ErrorCode.CANCELLED });
    await long;
  });
});
