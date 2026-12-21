// Runs the store adapter and the limits against a REAL Upstash Redis database.
// Skipped unless both TEST_UPSTASH_URL and TEST_UPSTASH_TOKEN are set, so `npm test` and CI never touch
// a real database. Point it at a throwaway database, never the production one:
//
//   TEST_UPSTASH_URL=https://... TEST_UPSTASH_TOKEN=... npm test -- upstash.integration
//
// Every key it writes starts with a random prefix and expires within two minutes.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { reserveRun, settleRun, UpstashStore, type Limits, type Store } from "../src/limits.js";

const url = process.env.TEST_UPSTASH_URL;
const token = process.env.TEST_UPSTASH_TOKEN;

// Puts every key under one prefix and caps every expiry, so a test run cannot leave anything behind.
function prefixed(inner: Store, prefix: string): Store {
  return {
    get: (key) => inner.get(prefix + key),
    getMany: (keys) => inner.getMany(keys.map((key) => prefix + key)),
    set: (key, value, ttl) => inner.set(prefix + key, value, Math.min(ttl ?? 120, 120)),
    incrBy: (key, amount, ttl) => inner.incrBy(prefix + key, amount, Math.min(ttl, 120)),
  };
}

describe.skipIf(!url || !token)("against a real Upstash database", () => {
  const store = prefixed(new UpstashStore(url ?? "", token ?? ""), `citest:${randomUUID()}:`);
  const now = new Date("2026-12-18T18:00:00Z");

  it("reads back what it wrote, counts up and down, and reports a missing key as null", async () => {
    expect(await store.get("missing")).toBeNull();
    await store.set("text", "hello", 60);
    expect(await store.get("text")).toBe("hello");
    expect(await store.incrBy("count", 3, 60)).toBe(3);
    expect(await store.incrBy("count", -1, 60)).toBe(2);
    expect(await store.get("count")).toBe("2");
    expect(await store.getMany(["text", "missing", "count"])).toEqual(["hello", null, "2"]);
  });

  it("holds the per-visitor cap when requests arrive at the same instant", async () => {
    const limits: Limits = { perIpPerHour: 3, perIpPerDay: 100, perDay: 100, cacheMinutes: 10, monthlyBudgetUsd: 30, worstCaseRunUsd: 0.08 };
    const results = await Promise.all(Array.from({ length: 10 }, () => reserveRun(store, limits, now, "visitor-a")));
    expect(results.filter((r) => r === null)).toHaveLength(3);
    expect(results.filter((r) => r === "rate_limited")).toHaveLength(7);
  });

  it("lets only as many simultaneous runs through as the budget has room for, then settles to the real cost", async () => {
    const budget = prefixed(store, "budget:");
    const limits: Limits = { perIpPerHour: 100, perIpPerDay: 100, perDay: 100, cacheMinutes: 10, monthlyBudgetUsd: 0.2, worstCaseRunUsd: 0.08 };
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => reserveRun(budget, limits, now, `visitor-${i}`)));
    expect(results.filter((r) => r === null)).toHaveLength(2);
    expect(results.filter((r) => r === "budget")).toHaveLength(8);
    await settleRun(budget, now, limits, 0.0256);
    expect(Number(await budget.get("spend:202612")) / 1e6).toBeCloseTo(0.08 + 0.0256, 6);
  });
});
