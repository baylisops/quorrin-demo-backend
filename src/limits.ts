// Counters, cache and switches. Everything that protects the API key's budget lives here.

export interface Store {
  get(key: string): Promise<string | null>;
  /** Reads several keys in one round trip, in the order given. */
  getMany(keys: string[]): Promise<(string | null)[]>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  /** Adds a whole number to a counter and returns the new total. Sets the expiry when the key is new. */
  incrBy(key: string, amount: number, ttlSeconds: number): Promise<number>;
}

// For tests and local development only. A serverless function forgets this between cold starts,
// so live runs stay off when this is the store in use (see liveBlocker in config.ts).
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
  async getMany(keys: string[]) {
    return keys.map((key) => this.live(key)?.value ?? null);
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
  // Redis answers GET with a string, a number for a counter on some plans, or null. Anything else is not a value.
  private static text(value: unknown): string | null {
    return typeof value === "string" ? value : typeof value === "number" ? String(value) : null;
  }
  async get(key: string) {
    const [value] = await this.pipeline([["GET", key]]);
    return UpstashStore.text(value);
  }
  async getMany(keys: string[]) {
    if (keys.length === 0) return [];
    const values = await this.pipeline(keys.map((key) => ["GET", key]));
    return keys.map((_, i) => UpstashStore.text(values[i]));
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
  perIpPerDay: number;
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

export type Refusal = "rate_limited" | "visitor_daily_limit" | "daily_limit" | "budget";

export const spendKey = (at: Date) => `spend:${monthKey(at)}`;
const MONTH_TTL = 40 * 86_400;

// Reserves everything a run needs before the model is called: its worst-case cost against the monthly
// budget, one of the visitor's runs this hour, one of the visitor's runs today, and one of today's
// runs. Each counter is raised in a single step, so requests that arrive at the same instant cannot
// all slip under a limit. When a later limit refuses the run, what was reserved for it is handed back.
// The visitor's key already changes every day, so their daily counter needs no date of its own.
export async function reserveRun(store: Store, limits: Limits, at: Date, visitor: string): Promise<Refusal | null> {
  const worst = Math.round(limits.worstCaseRunUsd * MICRO);
  const taken: [string, number, number][] = [];
  const take = async (key: string, amount: number, ttl: number) => {
    const total = await store.incrBy(key, amount, ttl);
    taken.push([key, amount, ttl]);
    return total;
  };
  const refuse = async (why: Refusal): Promise<Refusal> => {
    for (const [key, amount, ttl] of taken) await store.incrBy(key, -amount, ttl);
    return why;
  };
  if ((await take(spendKey(at), worst, MONTH_TTL)) > Math.round(limits.monthlyBudgetUsd * MICRO)) return refuse("budget");
  if ((await take(`ip:${visitor}:${hourKey(at)}`, 1, 3600)) > limits.perIpPerHour) return refuse("rate_limited");
  if ((await take(`ipday:${visitor}`, 1, 90_000)) > limits.perIpPerDay) return refuse("visitor_daily_limit");
  if ((await take(`day:${dayKey(at)}`, 1, 90_000)) > limits.perDay) return refuse("daily_limit");
  return null;
}

// After a run that answered: swap the worst-case reservation for what the run really cost, and count
// it in the average. `at` is the time the run was reserved, so a run that crosses midnight at the end
// of a month is settled in the month it was reserved in. A run that failed is not settled: its
// worst-case reservation stays in the month's spend, because the call may still have been billed, and
// it never enters the average.
export async function settleRun(store: Store, at: Date, limits: Limits, costUsd: number): Promise<void> {
  const worst = Math.round(limits.worstCaseRunUsd * MICRO);
  const cost = Math.round(costUsd * MICRO);
  await store.incrBy(spendKey(at), cost - worst, MONTH_TTL);
  await store.incrBy("ok:cost_micro", cost, 400 * 86_400);
  await store.incrBy("ok:count", 1, 400 * 86_400);
}

// The off switch, the month's counted spend, and the number and average cost of runs that answered,
// read in one round trip. The average uses counters started with this version, so no failed run is in it.
export async function readStatus(store: Store, now: Date) {
  const [off, spend, count, total] = await store.getMany(["switch:off", spendKey(now), "ok:count", "ok:cost_micro"]);
  const runs = Number(count ?? 0);
  return {
    switchedOff: off === "1",
    monthUsd: Math.max(Number(spend ?? 0) / MICRO, 0),
    runs,
    averageRunUsd: runs > 0 ? Number(total ?? 0) / MICRO / runs : null,
  };
}
