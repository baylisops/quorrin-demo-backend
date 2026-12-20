# quorrin-demo-backend

The live-run backend and MCP server behind the pricing agent demo at
[mikebaylis.com/demo/pricing-agent](https://mikebaylis.com/demo/pricing-agent).

The demo shows an AI agent reviewing a special price request against a company's pricing rules, then stopping
for a person to decide. The agent recommends, flags or routes. It never approves a price.

Quorrin Interconnect is a fictional company. Every part, customer, price, cost and agreement in this repo is made up.

**Status on 2026-12-20:** deployed and tested. Three live runs were made on Dec 20, 2026 and each matched the
reference calculation. Live runs are switched on and off at the server; the demo page shows whether they are on
right now. What has and has not been confirmed is listed [below](#confirmed-and-not-confirmed).

**Who did what:** Mike Baylis wrote the brief and the rules the agent must never break. Claude, Anthropic's AI
model, wrote the code. Mike ran the agent's test runs shown on the demo page, and every result was scored against
a reference calculation.

## Why this is a separate repo

The website's repo never holds an API key and imports nothing from here. The page calls two routes on this
backend, `GET /api/status` and `POST /api/run`, and nothing else.

## What it does

| Route | What it does |
| --- | --- |
| `POST /api/run` | Body `{"preset":"SPR-101"}`. One of five preset requests only. Returns `{trace, verified, cached}`. |
| `GET /api/status` | Whether live runs are on, the limits, and this month's spend. No secrets. |
| `POST /api/admin/live` | Body `{"on":false}` with an admin token. The off switch. No redeploy needed. |
| `ALL /api/mcp` | The MCP server: `get_rules`, `get_part`, `get_customer`, `get_agreements`. Read-only. Needs its own token. |

A live run works like this:

1. The server turns the preset into request text. The visitor supplies no text at all.
2. It calls the Claude Messages API with the MCP connector pointed at `/api/mcp`, so the model looks up the
   rules, the part, the customer and the agreements through four read-only tools.
3. It builds a trace from the API's own `mcp_tool_use` and `mcp_tool_result` blocks. The lookup steps on the page
   are what the API reported, not the model's account of what it did.
4. It checks the model's answer against a reference calculation in `src/engine.ts`: the result, who it goes
   to and the deciding check. It also compares the price-book row `get_part` returned with its own copy. A run
   that fails either check, or is worded as an approval, is returned with `verified: false`, and the page does
   not show it.

## Guardrails, each covered by a test

- Live runs are off unless `LIVE_ENABLED=true` and the key, model, prices, MCP URL and a durable store are all set.
- Preset IDs only. Any other body is rejected before a model is called. No visitor text reaches the model.
- A cap on live runs per visitor per hour and a cap per day. The defaults are 12 and 40, and both can be changed with
  environment variables. `GET /api/status` reports the values in force.
- The same preset within 10 minutes replays the stored run instead of calling the model again.
- A monthly budget guard (default $30) that counts a run before it starts, and counts the worst case if a call fails.
- A model call that hasn't answered in 60 seconds is abandoned and counted as a worst-case run.
- An admin off switch stored outside the code.
- The API key is read from the environment, sent only to api.anthropic.com, and never returned or logged.
- IP addresses are never stored. A visitor is counted by a salted hash that changes every day.

## Layout

| Path | What's in it |
| --- | --- |
| `src/app.ts` | Entry point. Reads the environment and wires the real dependencies. Vercel starts here. |
| `src/routes.ts` | The four routes. |
| `src/claude.ts` | The system prompt, the Claude request and the trace builder. |
| `src/config.ts` | Every setting, read from environment variables. |
| `src/limits.ts` | Counters, cache, budget guard and the store adapters. |
| `src/mcp.ts`, `src/lookups.ts` | The MCP server and its four lookups. |
| `src/reference.ts`, `src/engine.ts` | The made-up data and the reference calculation. |
| `src/tests-data.ts`, `test/` | The test requests and the automated tests. |

## Environment variables

| Name | Needed | Notes |
| --- | --- | --- |
| `LIVE_ENABLED` | to go live | `true` turns live runs on. Leave unset until everything else is checked. |
| `ANTHROPIC_API_KEY` | to go live | Use a key from its own Console workspace with a monthly spend limit. Mark it Sensitive in Vercel. |
| `MODEL` | to go live | The model ID to call. |
| `PRICE_IN_PER_MTOK`, `PRICE_OUT_PER_MTOK` | to go live | That model's prices in USD per million tokens, from Anthropic's pricing page. The budget guard refuses to run without them. |
| `MCP_PUBLIC_URL` | to go live | `https://<your-deployment>/api/mcp` |
| `MCP_TOKEN` | always | A long random string. Also sent to Anthropic as the connector's `authorization_token`. |
| `ADMIN_TOKEN` | always | A different long random string. |
| `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` and `KV_REST_API_TOKEN` | to go live | The durable store for counters, cache and the off switch. Either pair works. The second pair is what the Upstash integration in the Vercel Marketplace sets. |
| `ALLOWED_ORIGINS` | always | Comma-separated origins allowed to call the API, for example `https://mikebaylis.com`. |
| `VISITOR_SALT` | recommended | Random string mixed into the visitor hash. |
| `MONTHLY_BUDGET_USD`, `PER_IP_PER_HOUR`, `PER_DAY`, `CACHE_MINUTES`, `MAX_TOKENS`, `INPUT_TOKEN_CEILING`, `MODEL_TIMEOUT_SECONDS` | optional | Defaults: 30, 12, 40, 10, 2000, 30000, 60. |
| `ANTHROPIC_VERSION`, `ANTHROPIC_BETA` | optional | Defaults `2026-10-21` and `mcp-client-2025-11-20`. Both were checked against Anthropic's docs on 2026-12-20. |

Never commit a key or token. `.env*` files are ignored by git.

## Run the tests

Needs Node 22.

```
npm install
npm run typecheck
npm test
```

The tests use a stand-in for the Claude API and for the store, so they need no key and cost nothing.

## Deploy your own copy

This runs on Vercel as a Hono app with Upstash Redis as the store.

1. Import the repo as a new Vercel project. Vercel detects Hono from `src/app.ts`.
2. Add a Redis store and the environment variables above. Leave `LIVE_ENABLED` unset.
3. Deploy. A new project's first deployment goes to production.
4. Check that `GET /api/status` returns `"live": false` with `"reason": "switched_off"`.
5. Add `MCP_PUBLIC_URL` with the deployment's address and redeploy.
6. Only then set `LIVE_ENABLED=true`, redeploy, make one run and read the whole response before trusting it.

## Confirmed and not confirmed

Confirmed on Dec 20, 2026, in production:

- Three live runs, each matching the reference calculation: SPR-107 called directly, SPR-107 from the demo page,
  and the export-controlled request SPR-120 from a phone.
- How long a run takes. Two of those runs were timed by the server at 11.3 and 6.8 seconds. The 60-second timeout
  stays as a wide margin.
- The Upstash adapter against the real database: counters, cache and expiries were read and written.
- One call before those failed in under a second, before the model answered. Its status code was not captured, so
  the cause is not established. Error logging was added afterwards.

Not confirmed yet:

- Three of the five presets have not been run live: SPR-101, SPR-119 and SPR-123.
- Behaviour under many requests at once. The automated tests cover the limits one request at a time.
- The automated tests use a stand-in for the Claude API and for the store. None of them calls either service.

## Sources (checked 2026-12-20)

- MCP connector: https://platform.claude.com/docs/en/agents-and-tools/mcp-connector
- API versions: https://platform.claude.com/docs/en/api/versioning
- Workspaces and spend limits: https://platform.claude.com/docs/en/manage-claude/workspaces
- Hono on Vercel: https://vercel.com/docs/frameworks/backend/hono
- Vercel Functions limits: https://vercel.com/docs/functions/limitations
- Upstash Redis on Vercel: https://upstash.com/docs/redis/howto/vercelintegration

## Licence

MIT. See `LICENSE`.
