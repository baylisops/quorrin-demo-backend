// The HTTP surface: one endpoint the page calls, a status endpoint, an admin switch and the MCP server.

import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { BadModelOutput, runLive } from "./claude.js";
import { liveBlocker, worstCaseRunUsd, type Config } from "./config.js";
import type { RequestInput } from "./engine.js";
import { readStatus, reserveRun, settleRun, type Limits, type Store } from "./limits.js";
import { logEvent } from "./log.js";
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
  /** Turns "ip|day" into the visitor's counter key. In production a keyed hash with the salt. */
  hash: (text: string) => Promise<string>;
}

// Compares two secrets in constant time. Both are hashed first, so neither the length nor the
// position of the first wrong character shows in how long the comparison takes.
export function sameSecret(given: string, expected: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(given), digest(expected));
}
const bearer = (header: string | undefined) => (header?.startsWith("Bearer ") ? header.slice(7) : "");

// A stored run is only replayed if it still has the shape that was stored: a verified trace.
function readCached(text: string | null): { trace: unknown; verified: true } | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as { trace?: unknown; verified?: unknown } | null;
    return value !== null && typeof value === "object" && value.verified === true && typeof value.trace === "object" && value.trace !== null
      ? { trace: value.trace, verified: true }
      : null;
  } catch {
    return null;
  }
}

export function buildApp(deps: Deps) {
  const { config, store } = deps;
  const app = new Hono();
  const limits: Limits = {
    perIpPerHour: config.perIpPerHour,
    perIpPerDay: config.perIpPerDay,
    perDay: config.perDay,
    cacheMinutes: config.cacheMinutes,
    monthlyBudgetUsd: config.monthlyBudgetUsd,
    worstCaseRunUsd: worstCaseRunUsd(config),
  };

  // If the store cannot be reached, nothing runs: the limits and the budget could not be counted.
  app.onError((error, c) => {
    logEvent("request_failed", { path: c.req.path, error: error instanceof Error ? `${error.name}: ${error.message}` : "unknown error" });
    return c.json({ error: "unavailable" }, 503);
  });

  app.use("/api/*", async (c, next) => {
    const origin = c.req.header("origin");
    // Every answer depends on who asked, so no cache may hand one origin's answer to another.
    c.header("vary", "origin");
    if (origin && config.allowedOrigins.includes(origin)) {
      c.header("access-control-allow-origin", origin);
      c.header("access-control-allow-headers", "content-type");
      c.header("access-control-allow-methods", "GET, POST, OPTIONS");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    return next();
  });

  const blocker = async () => liveBlocker(config) ?? ((await store.get("switch:off")) === "1" ? "switched_off" : null);

  // Needs no token: it holds no secret and starts nothing. A browser will only let the allowed
  // origins read it, because only they get the CORS header above. One store round trip per call.
  app.get("/api/status", async (c) => {
    const state = await readStatus(store, deps.now());
    const reason = liveBlocker(config) ?? (state.switchedOff ? "switched_off" : null);
    const spend = state;
    return c.json({
      live: reason === null,
      reason,
      presets: PRESET_IDS,
      limits: {
        per_visitor_per_hour: config.perIpPerHour,
        per_visitor_per_day: config.perIpPerDay,
        per_day: config.perDay,
        cache_minutes: config.cacheMinutes,
        monthly_budget_usd: config.monthlyBudgetUsd,
      },
      month_spend_usd: Math.round(spend.monthUsd * 100) / 100,
      runs: spend.runs,
      average_run_usd: spend.averageRunUsd === null ? null : Math.round(spend.averageRunUsd * 10_000) / 10_000,
    });
  });

  app.post("/api/run", async (c) => {
    // Only the demo page may start a run. A browser always sends Origin on a cross-site POST, so a
    // request with no Origin, or another site's, is not the page. This stops other pages and casual
    // scripts from using up the limits. It does not stop someone who forges the header: the limits
    // and the budget guard below are what bound the cost.
    const origin = c.req.header("origin");
    if (!origin || !config.allowedOrigins.includes(origin)) return c.json({ error: "forbidden_origin" }, 403);
    const type = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") return c.json({ error: "unsupported_media_type" }, 415);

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

    const cached = readCached(await store.get(`cache:${preset}`));
    if (cached) return c.json({ ...cached, cached: true });

    const ip = (c.req.header("x-forwarded-for") ?? "unknown").split(",")[0]?.trim() || "unknown";
    // One moment stands for the whole run: the counters it is reserved under and the month it is settled in.
    const at = deps.now();
    const visitor = (await deps.hash(`${ip}|${at.toISOString().slice(0, 10)}`)).slice(0, 24);
    const refusal = await reserveRun(store, limits, at, visitor);
    // A visitor who has used their own runs for the day gets the same answer as when the day's runs are gone.
    if (refusal === "visitor_daily_limit") return c.json({ error: "daily_limit", scope: "visitor" }, 429);
    if (refusal) return c.json({ error: refusal }, refusal === "budget" ? 503 : 429);

    let result;
    try {
      result = await runLive(config, request, deps.fetchImpl, deps.now);
    } catch (error) {
      // The run may still have been billed, so its worst-case reservation stays counted.
      logEvent("run_failed", { preset, error: error instanceof Error ? `${error.name}: ${error.message}` : "unknown error" });
      return c.json({ error: error instanceof BadModelOutput ? "bad_model_output" : "model_call_failed" }, 502);
    }
    const payload = { trace: result.trace, verified: result.verified };
    try {
      await settleRun(store, at, limits, result.costUsd);
      // Only a verified run is kept for replay. A run that failed the checks is never served again.
      if (result.verified) await store.set(`cache:${preset}`, JSON.stringify(payload), config.cacheMinutes * 60);
    } catch (error) {
      // The model answered and the answer was checked, so the visitor still gets it. The run stays
      // counted at its worst case, which is the safe side.
      logEvent("store_failed_after_run", { preset, error: error instanceof Error ? `${error.name}: ${error.message}` : "unknown error" });
    }
    // A hidden run is logged with the checks it failed and the model's own next step, so it can be
    // diagnosed. Both come from made-up data: no visitor text exists to end up in a log.
    if (!result.verified) logEvent("run_not_verified", { preset, failed: result.failed.join(","), next_step: result.trace.outcome.next_step.slice(0, 300) });
    return c.json({ ...payload, cached: false });
  });

  app.post("/api/admin/live", async (c) => {
    if (!config.adminToken || !sameSecret(bearer(c.req.header("authorization")), config.adminToken)) return c.json({ error: "unauthorized" }, 401);
    const body = (await c.req.json().catch(() => null)) as { on?: unknown } | null;
    if (typeof body?.on !== "boolean") return c.json({ error: "bad_request" }, 400);
    await store.set("switch:off", body.on ? "0" : "1");
    return c.json({ live_switch: body.on ? "on" : "off" });
  });

  app.all("/api/mcp", async (c) => {
    if (!config.mcpToken || !sameSecret(bearer(c.req.header("authorization")), config.mcpToken)) return c.json({ error: "unauthorized" }, 401);
    return deps.mcp(c.req.raw);
  });

  return app;
}
