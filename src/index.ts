// Entry point for Vercel. Reads the environment once and wires the real dependencies.
import { buildApp } from "./app.js";
import { readConfig, redisCredentials } from "./config.js";
import { MemoryStore, UpstashStore, type Store } from "./limits.js";
import { mcpHandler } from "./mcp.js";

const env = process.env;
const redis = redisCredentials(env);
const store: Store = redis ? new UpstashStore(redis.url, redis.token) : new MemoryStore();

const app = buildApp({
  config: readConfig(env, redis !== null || env.ALLOW_MEMORY_STORE === "true"),
  store,
  fetchImpl: fetch,
  now: () => new Date(),
  mcp: mcpHandler,
  hash: async (text) => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.VISITOR_SALT ?? ""}${text}`));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  },
});

export default app;
