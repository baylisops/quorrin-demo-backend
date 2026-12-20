// Entry point for Vercel. Reads the environment once and wires the real dependencies.
// Vercel picks the entry file by name, trying app, then index, then server (top level first, then src),
// and needs that file to import hono and default-export the app. This file is that entry: keep it so.
import { Hono } from "hono";
import { buildApp } from "./routes.js";
import { readConfig, redisCredentials } from "./config.js";
import { MemoryStore, UpstashStore, type Store } from "./limits.js";
import { mcpHandler } from "./mcp.js";

const env = process.env;
const redis = redisCredentials(env);
const store: Store = redis ? new UpstashStore(redis.url, redis.token) : new MemoryStore();

const app = new Hono();
app.route(
  "/",
  buildApp({
    config: readConfig(env, redis !== null || env.ALLOW_MEMORY_STORE === "true"),
    store,
    fetchImpl: fetch,
    now: () => new Date(),
    mcp: mcpHandler,
    hash: async (text) => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.VISITOR_SALT ?? ""}${text}`));
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    },
  }),
);

export default app;
