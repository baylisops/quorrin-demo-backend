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
}

// Upstash Redis over its REST API, so no Redis client is needed. Unit-tested with a mocked fetch only:
// it has not been run against a real Upstash database yet.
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
    return typeof value === "string" ? value : value === null || value === undefined ? null : String(value);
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

// Counts the run before the model is called, so two requests at once cannot both slip under a limit.
export async function reserveRun(store: Store, limits: Limits, now: Date, visitor: string): Promise<Refusal | null> {
  const spent = Number((await store.get(`spend:${monthKey(now)}`)) ?? 0) / MICRO;
  if (spent + limits.worstCaseRunUsd > limits.monthlyBudgetUsd) return "budget";
  const perIp = await store.incrBy(`ip:${visitor}:${hourKey(now)}`, 1, 3600);
  if (perIp > limits.perIpPerHour) return "rate_limited";
  const today = await store.incrBy(`day:${dayKey(now)}`, 1, 90_000);
  if (today > limits.perDay) return "daily_limit";
  return null;
}

export async function recordSpend(store: Store, now: Date, costUsd: number): Promise<void> {
  await store.incrBy(`spend:${monthKey(now)}`, Math.round(costUsd * MICRO), 40 * 86_400);
  await store.incrBy("runs:cost_micro", Math.round(costUsd * MICRO), 400 * 86_400);
  await store.incrBy("runs:count", 1, 400 * 86_400);
}

export async function spendSoFar(store: Store, now: Date) {
  const month = Number((await store.get(`spend:${monthKey(now)}`)) ?? 0) / MICRO;
  const count = Number((await store.get("runs:count")) ?? 0);
  const total = Number((await store.get("runs:cost_micro")) ?? 0) / MICRO;
  return { monthUsd: month, runs: count, averageRunUsd: count > 0 ? total / count : null };
}
