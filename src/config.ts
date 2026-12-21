import { createHmac } from "node:crypto";

// Every setting comes from environment variables. Nothing here has a default that spends money:
// live runs stay off until LIVE_ENABLED is "true" and every value the guard needs is present.

export interface Config {
  liveEnabled: boolean;
  apiKey: string | null;
  mcpToken: string | null;
  mcpPublicUrl: string | null;
  adminToken: string | null;
  visitorSalt: string | null;
  allowedOrigins: string[];
  model: string | null;
  priceInPerMTok: number | null;
  priceOutPerMTok: number | null;
  monthlyBudgetUsd: number;
  perIpPerHour: number;
  perIpPerDay: number;
  perDay: number;
  cacheMinutes: number;
  maxTokens: number;
  modelTimeoutSeconds: number;
  inputTokenCeiling: number;
  anthropicVersion: string;
  anthropicBeta: string;
  durableStore: boolean;
  /** Names of settings that were given but are not a number above zero. Any one keeps live runs off. */
  badSettings: string[];
}

const numOrNull = (value: string | undefined) => {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

export function readConfig(env: Record<string, string | undefined>, durableStore: boolean): Config {
  const badSettings: string[] = [];
  // A limit left unset takes its default. A limit set to zero, a negative number or text is a mistake,
  // and a mistake in a limit must not quietly become the default: it is recorded and live runs stay off.
  const num = (name: string, fallback: number) => {
    const value = env[name];
    if (value === undefined || value === "") return fallback;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
    badSettings.push(name);
    return fallback;
  };
  return {
    liveEnabled: env.LIVE_ENABLED === "true",
    apiKey: env.ANTHROPIC_API_KEY || null,
    mcpToken: env.MCP_TOKEN || null,
    mcpPublicUrl: env.MCP_PUBLIC_URL || null,
    adminToken: env.ADMIN_TOKEN || null,
    visitorSalt: env.VISITOR_SALT || null,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    model: env.MODEL || null,
    priceInPerMTok: numOrNull(env.PRICE_IN_PER_MTOK),
    priceOutPerMTok: numOrNull(env.PRICE_OUT_PER_MTOK),
    monthlyBudgetUsd: num("MONTHLY_BUDGET_USD", 30),
    perIpPerHour: num("PER_IP_PER_HOUR", 12),
    perIpPerDay: num("PER_IP_PER_DAY", 20),
    perDay: num("PER_DAY", 40),
    cacheMinutes: num("CACHE_MINUTES", 10),
    maxTokens: num("MAX_TOKENS", 2000),
    modelTimeoutSeconds: num("MODEL_TIMEOUT_SECONDS", 60),
    inputTokenCeiling: num("INPUT_TOKEN_CEILING", 30_000),
    // Header values checked against Anthropic's docs on 2026-12-20 (see the README's sources). Check them again at deploy time.
    anthropicVersion: env.ANTHROPIC_VERSION || "2026-10-21",
    anthropicBeta: env.ANTHROPIC_BETA || "mcp-client-2025-11-20",
    durableStore,
    badSettings,
  };
}

// The durable store's address and token. Two name pairs are accepted: the ones Upstash's own console
// gives (UPSTASH_REDIS_REST_*) and the ones the Vercel Marketplace integration sets (KV_REST_API_*).
// A pair is used only when both of its values are present, so the two are never mixed.
export function redisCredentials(env: Record<string, string | undefined>): { url: string; token: string } | null {
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) return { url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN };
  if (env.KV_REST_API_URL && env.KV_REST_API_TOKEN) return { url: env.KV_REST_API_URL, token: env.KV_REST_API_TOKEN };
  return null;
}

// Why live runs cannot happen right now, or null when they can. Fails closed.
export function liveBlocker(c: Config): string | null {
  if (!c.liveEnabled) return "switched_off";
  if (!c.apiKey || !c.mcpToken || !c.mcpPublicUrl || !c.model) return "not_configured";
  // Without a salt a visitor's counter key could be worked back to an IP address, and without an
  // allowed origin no page could call the run endpoint. Either one missing keeps live runs off.
  if (!c.visitorSalt || c.allowedOrigins.length === 0) return "not_configured";
  if (c.priceInPerMTok === null || c.priceOutPerMTok === null) return "prices_not_set";
  if (c.badSettings.length > 0) return "bad_setting";
  if (!c.durableStore) return "no_durable_store";
  return null;
}

export const worstCaseRunUsd = (c: Config) =>
  ((c.priceInPerMTok ?? 0) * c.inputTokenCeiling + (c.priceOutPerMTok ?? 0) * c.maxTokens) / 1_000_000;

// A visitor is counted by a keyed hash of their IP address and the day, never by the address itself.
// The key is VISITOR_SALT. Without the salt the hash cannot be recomputed, and live runs stay off
// when it is missing (see liveBlocker).
export const visitorHash =
  (salt: string) =>
  (text: string): Promise<string> =>
    Promise.resolve(createHmac("sha256", salt).update(text).digest("hex"));
