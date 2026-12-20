// Entry point for Vercel. Reads the environment once and wires the real dependencies.
// Vercel picks the entry file by name, trying app, then index, then server (top level first, then src),
// and needs that file to import hono and default-export the app. This file is that entry: keep it so.
import { Hono } from "hono";
import { buildApp } from "./routes.js";
import { readConfig, redisCredentials, visitorHash } from "./config.js";
import { MemoryStore, UpstashStore, type Store } from "./limits.js";
import { mcpHandler } from "./mcp.js";

const env = process.env;
const redis = redisCredentials(env);
const store: Store = redis ? new UpstashStore(redis.url, redis.token) : new MemoryStore();
// Live runs need the durable store. Without Redis credentials the in-memory store below is used,
// config.durableStore is false, and liveBlocker keeps live runs off. There is no switch around that.
const config = readConfig(env, redis !== null);

const app = new Hono();
app.route(
  "/",
  buildApp({
    config,
    store,
    fetchImpl: fetch,
    now: () => new Date(),
    mcp: mcpHandler,
    hash: visitorHash(config.visitorSalt ?? ""),
  }),
);

export default app;
