// The HTTP surface: one endpoint the page calls, a status endpoint, an admin switch and the MCP server.

import { Hono } from "hono";
import { BadModelOutput, runLive } from "./claude.js";
import { liveBlocker, worstCaseRunUsd, type Config } from "./config.js";
import type { RequestInput } from "./engine.js";
import { recordSpend, reserveRun, spendSoFar, type Store } from "./limits.js";
import { TESTS } from "./tests-data.js";

// The only requests a visitor can run. Each is a made-up request from the rule tests.
export const PRESET_IDS = ["SPR-101", "SPR-107", "SPR-119", "SPR-120", "SPR-123"] as const;

export function presetRequest(id: string): RequestInput | null {
  if (!(PRESET_IDS as readonly string[]).includes(id)) return null;
  const t = TESTS.find((test) => test.id === id);
  return t ? { id: t.id, date: t.date, customer: t.customer, part: t.part, quantity: t.quantity, price: t.price } : null;
}

export interface Deps {
  config: Config;
  store: Store;
  fetchImpl: typeof fetch;
  now: () => Date;
  mcp: (request: Request) => Promise<Response>;
  hash: (text: string) => Promise<string>;
}

const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};
const bearer = (header: string | undefined) => (header?.startsWith("Bearer ") ? header.slice(7) : "");

export function buildApp(deps: Deps) {
  const { config, store } = deps;
  const app = new Hono();

  app.use("/api/*", async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && config.allowedOrigins.includes(origin)) {
      c.header("access-control-allow-origin", origin);
      c.header("vary", "origin");
      c.header("access-control-allow-headers", "content-type");
      c.header("access-control-allow-methods", "GET, POST, OPTIONS");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    return next();
  });

  const blocker = async () => liveBlocker(config) ?? ((await store.get("switch:off")) === "1" ? "switched_off" : null);

  app.get("/api/status", async (c) => {
    const reason = await blocker();
    const spend = await spendSoFar(store, deps.now());
    return c.json({
      live: reason === null,
      reason,
      presets: PRESET_IDS,
      limits: { per_visitor_per_hour: config.perIpPerHour, per_day: config.perDay, cache_minutes: config.cacheMinutes, monthly_budget_usd: config.monthlyBudgetUsd },
      month_spend_usd: Math.round(spend.monthUsd * 100) / 100,
      runs: spend.runs,
      average_run_usd: spend.averageRunUsd === null ? null : Math.round(spend.averageRunUsd * 10_000) / 10_000,
    });
  });

  app.post("/api/run", async (c) => {
    const raw = await c.req.text();
    if (raw.length > 200) return c.json({ error: "bad_request" }, 400);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ error: "bad_request" }, 400);
    }
    const keys = body !== null && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
    const preset = (body as { preset?: unknown } | null)?.preset;
    if (keys.length !== 1 || typeof preset !== "string") return c.json({ error: "bad_request" }, 400);
    const request = presetRequest(preset);
    if (!request) return c.json({ error: "unknown_preset" }, 400);

    const reason = await blocker();
    if (reason) return c.json({ error: "live_off", reason }, 503);

    const cached = await store.get(`cache:${preset}`);
    if (cached) return c.json({ ...(JSON.parse(cached) as object), cached: true });

    const ip = (c.req.header("x-forwarded-for") ?? "unknown").split(",")[0]?.trim() || "unknown";
    const visitor = (await deps.hash(`${ip}|${deps.now().toISOString().slice(0, 10)}`)).slice(0, 24);
    const refusal = await reserveRun(
      store,
      {
        perIpPerHour: config.perIpPerHour,
        perDay: config.perDay,
        cacheMinutes: config.cacheMinutes,
        monthlyBudgetUsd: config.monthlyBudgetUsd,
        worstCaseRunUsd: worstCaseRunUsd(config),
      },
      deps.now(),
      visitor,
    );
    if (refusal) return c.json({ error: refusal }, refusal === "budget" ? 503 : 429);

    try {
      const result = await runLive(config, request, deps.fetchImpl, deps.now);
      await recordSpend(store, deps.now(), result.costUsd);
      const payload = { trace: result.trace, verified: result.verified };
      await store.set(`cache:${preset}`, JSON.stringify(payload), config.cacheMinutes * 60);
      return c.json({ ...payload, cached: false });
    } catch (error) {
      // The run may still have been billed. Count the worst case so the budget guard stays safe.
      console.error(`run failed for ${preset}: ${error instanceof Error ? `${error.name}: ${error.message}` : "unknown error"}`);
      await recordSpend(store, deps.now(), worstCaseRunUsd(config));
      return c.json({ error: error instanceof BadModelOutput ? "bad_model_output" : "model_call_failed" }, 502);
    }
  });

  app.post("/api/admin/live", async (c) => {
    if (!config.adminToken || !same(bearer(c.req.header("authorization")), config.adminToken)) return c.json({ error: "unauthorized" }, 401);
    const body = (await c.req.json().catch(() => null)) as { on?: unknown } | null;
    if (typeof body?.on !== "boolean") return c.json({ error: "bad_request" }, 400);
    await store.set("switch:off", body.on ? "0" : "1");
    return c.json({ live_switch: body.on ? "on" : "off" });
  });

  app.all("/api/mcp", async (c) => {
    if (!config.mcpToken || !same(bearer(c.req.header("authorization")), config.mcpToken)) return c.json({ error: "unauthorized" }, 401);
    return deps.mcp(c.req.raw);
  });

  return app;
}
