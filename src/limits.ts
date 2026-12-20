// Counters, cache and switches. Everything that protects the API key's budget lives here.

export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  /** Adds a whole number to a counter and returns the new total. Sets the expiry when the key is new. */
  incrBy(key: string, amount: number, ttlSeconds: number): Promise<number>;
}

// For tests and local development only. A serverless function forgets this between cold starts,
// so index.ts refuses to run live with it unless ALLOW_MEMORY_STORE is set.
export class MemoryStore implements Store {
  private data = new Map<string, { value: string; expires: number | null }>();
  constructor(private now: () => number = Date.now) {}
  private live(key: string) {
    const hit = this.data.get(key);
    if (hit && hit.expires !== null && hit.expires <= this.now()) {
      this.data.delete(key);
      return undefined;
    }
    return hit;
  }
  async get(key: string) {
    return this.live(key)?.value ?? null;
  }
  async set(key: string, value: string, ttlSeconds?: number) {
    this.data.set(key, { value, expires: ttlSeconds ? this.now() + ttlSeconds * 1000 : null });
  }
  async incrBy(key: string, amount: number, ttlSeconds: number) {
    const hit = this.live(key);
    const total = Number(hit?.value ?? 0) + amount;
    this.data.set(key, { value: String(total), expires: hit ? hit.expires : this.now() + ttlSeconds * 1000 });
    return total;
  }
  /** Every key held right now. For tests. */
  keys(): string[] {
    return [...this.data.keys()].filter((key) => this.live(key) !== undefined);
  }
}

// Upstash Redis over its REST API, so no Redis client is needed. The automated tests use a mocked fetch.
// It has run against the real database in production since Dec 20, 2026, and test/upstash.integration.test.ts
// exercises it against a real database when credentials are supplied.
export class UpstashStore implements Store {
  constructor(
    private url: string,
    private token: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}
  private async pipeline(commands: (string | number)[][]): Promise<unknown[]> {
    const res = await this.fetchImpl(`${this.url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify(commands),
    });
    if (!res.ok) throw new Error(`store error ${res.status}`);
    const body = (await res.json()) as { result?: unknown; error?: string }[];
    for (const item of body) if (item.error) throw new Error("store command failed");
    return body.map((item) => item.result);
  }
  async get(key: string) {
    const [value] = await this.pipeline([["GET", key]]);
    // Redis answers GET with a string, a number for a counter on some plans, or null. Anything else is not a value.
    return typeof value === "string" ? value : typeof value === "number" ? String(value) : null;
  }
  async set(key: string, value: string, ttlSeconds?: number) {
    await this.pipeline([ttlSeconds ? ["SET", key, value, "EX", ttlSeconds] : ["SET", key, value]]);
  }
  async incrBy(key: string, amount: number, ttlSeconds: number) {
    const [total] = await this.pipeline([
      ["INCRBY", key, Math.round(amount)],
      ["EXPIRE", key, ttlSeconds, "NX"],
    ]);
    return Number(total);
  }
}

export interface Limits {
  perIpPerHour: number;
  perDay: number;
  cacheMinutes: number;
  monthlyBudgetUsd: number;
  worstCaseRunUsd: number;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const hourKey = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}`;
export const dayKey = (d: Date) => hourKey(d).slice(0, 8);
export const monthKey = (d: Date) => hourKey(d).slice(0, 6);
const MICRO = 1_000_000;

export type Refusal = "rate_limited" | "daily_limit" | "budget";

const spendKey = (now: Date) => `spend:${monthKey(now)}`;
const MONTH_TTL = 40 * 86_400;

// Reserves everything a run needs before the model is called: its worst-case cost against the monthly
// budget, one of the visitor's runs this hour and one of today's runs. Each counter is raised in a
// single step, so requests that arrive at the same instant cannot all slip under a limit.
// When a later limit refuses the run, what was reserved for it is handed back.
export async function reserveRun(store: Store, limits: Limits, now: Date, visitor: string): Promise<Refusal | null> {
  const worst = Math.round(limits.worstCaseRunUsd * MICRO);
  const spent = await store.incrBy(spendKey(now), worst, MONTH_TTL);
  if (spent > Math.round(limits.monthlyBudgetUsd * MICRO)) {
    await store.incrBy(spendKey(now), -worst, MONTH_TTL);
    return "budget";
  }
  const ipKey = `ip:${visitor}:${hourKey(now)}`;
  const perIp = await store.incrBy(ipKey, 1, 3600);
  if (perIp > limits.perIpPerHour) {
    await store.incrBy(spendKey(now), -worst, MONTH_TTL);
    return "rate_limited";
  }
  const today = await store.incrBy(`day:${dayKey(now)}`, 1, 90_000);
  if (today > limits.perDay) {
    await store.incrBy(spendKey(now), -worst, MONTH_TTL);
    await store.incrBy(ipKey, -1, 3600);
    return "daily_limit";
  }
  return null;
}

// After a run that answered: swap the worst-case reservation for what the run really cost, and count
// it in the average. A run that failed is not settled: its worst-case reservation stays in the month's
// spend, because the call may still have been billed, and it never enters the average.
export async function settleRun(store: Store, now: Date, limits: Limits, costUsd: number): Promise<void> {
  const worst = Math.round(limits.worstCaseRunUsd * MICRO);
  const cost = Math.round(costUsd * MICRO);
  await store.incrBy(spendKey(now), cost - worst, MONTH_TTL);
  await store.incrBy("ok:cost_micro", cost, 400 * 86_400);
  await store.incrBy("ok:count", 1, 400 * 86_400);
}

// The month's counted spend, and the number and average cost of runs that answered.
// These use their own counters, started with this version, so no failed run is in the average.
export async function spendSoFar(store: Store, now: Date) {
  const month = Number((await store.get(spendKey(now))) ?? 0) / MICRO;
  const count = Number((await store.get("ok:count")) ?? 0);
  const total = Number((await store.get("ok:cost_micro")) ?? 0) / MICRO;
  return { monthUsd: Math.max(month, 0), runs: count, averageRunUsd: count > 0 ? total / count : null };
}
