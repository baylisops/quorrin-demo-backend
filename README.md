# Quorrin pricing agent: live backend and MCP server

A working AI agent demo. Claude reviews a special price request against nine pricing rules, looks up the data
through a read-only MCP server, and hands the request to the person who is allowed to decide. It never approves a
price. Plain code checks every live answer against a reference calculation before the page shows it.

**Try it:** [mikebaylis.com/demo/pricing-agent](https://mikebaylis.com/demo/pricing-agent) · **Built by** Mike
Baylis with Claude · **Data:** made up. Quorrin Interconnect is a fictional company, and so is every part,
customer, price, cost and agreement in this repo.

| | |
| --- | --- |
| Live runs | Five preset requests, about 10 seconds and about 2 cents each |
| Checked | 25 of 25 fresh live runs passed the server's check, Dec 20, 2026 |
| MCP server | Four read-only lookups: `get_rules`, `get_part`, `get_customer`, `get_agreements` |
| Guardrails | Preset requests only, caps per visitor and per day, a monthly budget guard, an off switch |

**The MCP server, in plain words:** a small, read-only service that gives Claude four lookups: the pricing rules,
a part from the price book, a customer, and that customer's agreements. MCP, the Model Context Protocol, is an
open standard for connecting AI models to tools and data. In a real company the same four lookups would point at
the ERP, the CRM and the contract library. Claude can read through them but cannot change anything.

**Status:** deployed. Live runs are switched on and off at the server, and the demo page shows whether they are on
right now. What has been confirmed against the real services, and what has not, is listed
[below](#confirmed-and-not-confirmed).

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
| `GET /api/status` | Whether live runs are on, the limits in force, this month's counted spend, and the number and average cost of runs that answered. No secrets, and no token needed. A browser only lets the allowed origins read it. |
| `POST /api/admin/live` | Body `{"on":false}` with the admin token. The off switch. No redeploy needed. |
| `ALL /api/mcp` | The MCP server: `get_rules`, `get_part`, `get_customer`, `get_agreements`. Read-only. Needs its own token. |

A live run works like this:

1. The server turns the preset into request text. The visitor supplies no text at all.
2. It reserves the run against the limits and the monthly budget. If any of them refuses, the model is not called.
3. It calls the Claude Messages API with the MCP connector pointed at `/api/mcp`, so the model looks up the
   rules, the part, the customer and the agreements through four read-only tools. The model's instructions are
   the short system prompt in `src/claude.ts`, written from the same rules as the skill. A live run does not
   load the skill file, and the trace says so in `run.instructions`.
   `get_rules` returns the nine checks in order and, for each one, the result and the role it leads to
   (`outcome_by_check`, `roles`), so the model copies those words instead of choosing its own.
4. It builds a trace from the API's own `mcp_tool_use` and `mcp_tool_result` blocks. The lookup steps on the page
   are what the API reported, not the model's account of what it did.
5. Plain code in `src/verify.ts` checks the run. A run that fails any check comes back with `verified: false`.
   The page does not show it, and it is never stored for replay.

## What "verified" means

All of these must hold. Each is reported by name in the trace's last step, so a failed run says which one failed.

| Field in the trace | What the server compared |
| --- | --- |
| `matches_reference` | The model's result, approver and deciding check equal the reference calculation in `src/engine.ts`. |
| `lookups_match` | Every lookup this request's answer depends on was made, with the right input, without an error, and returned exactly the server's own copy of that data. The rules and the price-book row are always needed. The customer is needed when the deciding check is 3 or later, the agreements when it is 6 or later. So a run that stops at an export-controlled part after reading the rules and the part is complete. Extra lookups are allowed. |
| `price_book_row_matches` | The row `get_part` returned for the request's part equals the server's own row. Left out when the run never looked the part up. |
| `numbers_match` | The model's quantity break, book price, discount, margin and agreement price equal the reference: prices to the cent, discount and margin to two decimals of a percent. When checks 1 to 5 decide, the model must have worked no numbers at all. When two agreements are active (check 6) the rules define no single agreement price, so that one field is not compared, and the numbers may be left out. |
| `check_answers_agree` | The model listed every check from 1 up to the deciding one, said no for each check before it and yes for the deciding one, and said yes for no other check. The page draws its check rows from that list, so a run that left one out, or marked two as deciding, would be drawn wrong. |
| `approval_wording_found` | Must be false. Looks in the reason and the next step for exactly these: the word "approved"; "I approve" or "we approve"; "approval granted", "given" or "confirmed"; a sentence that starts with "Approve" or "Please approve"; and "OK", "fine", "safe" or "clear to approve". The right answers themselves say things like "the Pricing Director decides whether to approve", and a Recommend result can say "recommend approval", so the word alone is not a fault. Other ways of wording an approval would get past it. |
| `price_in_next_step` | Must be false. Looks in the next step for a currency sign or code, a number with two decimals that is not a percentage, or a sum. "30%" passes. |
| `model_finished_its_answer` | The API reported `stop_reason: "end_turn"`, so the answer was not cut off or refused. |

What it does not cover: the model's wording beyond those two patterns, and the short evidence text it writes for
each check. A price written out in words, or a whole number with no currency sign, would get past the next-step
check. Those stay the model's own words.

## Guardrails

Each one has a block of tests with the same number in `test/backend.test.ts`, and a test fails if this list and
those blocks stop matching.

1. **Live runs are off unless everything they need is set.** `LIVE_ENABLED=true`, the API key, the model, its
   prices, the MCP address and token, the visitor salt, at least one allowed origin and a durable store. A limit
   set to zero, a negative number or text also keeps them off, so a typing mistake never becomes the default.
   If the store cannot be reached, the server answers 503 and calls nothing.
2. **Only the demo page can start a run.** `POST /api/run` needs an `Origin` header that is on the allowed list and
   `content-type: application/json`. Anything else gets 403 or 415 before a counter is touched.
   `GET /api/status` stays open.
3. **Preset requests only.** The body must be exactly `{"preset": "<one of five IDs>"}`. The request text is built
   on the server, so no visitor text reaches the model.
4. **A cap per visitor per hour, a cap per visitor per day, and a cap per day.** The defaults are 12, 20 and 40.
   All three can be changed with environment variables, and `GET /api/status` reports the values in force. Each
   counter is raised in one step before the model is called, so requests that arrive together cannot all slip
   under a cap.
5. **The same preset inside the cache window replays the stored run.** The default window is 10 minutes. Only a
   verified run is stored, and a stored entry that is damaged is ignored.
6. **A monthly budget, reserved before the model is called.** The default is $30. A run's worst-case cost is added
   to the month's spend before the call and swapped for the real cost afterwards. If the call fails, or the model
   answers in a form that can't be read, the worst case stays counted. That is the cautious side: a failed call
   may still have been billed. Failed runs are not part of the average cost that `GET /api/status` reports.
7. **A model call that has not answered in 60 seconds is abandoned** and counted as a worst-case run.
8. **An off switch that needs no redeploy.** `POST /api/admin/live` with the admin token. Tokens are compared in
   constant time.
9. **The key and the tokens go nowhere they should not.** The API key is read from the environment, sent only to
   api.anthropic.com, and never returned or logged. The MCP token is sent to Anthropic as the connector's
   `authorization_token`, which is how the model reaches the MCP server, and nowhere else.
10. **IP addresses are never stored.** A visitor is counted by a keyed hash (HMAC-SHA-256 with `VISITOR_SALT`) of
    their IP address and the day, so the key changes every day and cannot be recomputed without the salt.
11. **"Verified" is checked by code, not by the model.** See the table above.
12. **The MCP server is read-only and needs its own token.** Four lookups over made-up data. Nothing writes.
13. **A failed run can be diagnosed.** Each failure writes one structured log line. For a failed call it holds
    the API's status and message. For a run that was hidden it holds the names of the checks it failed and the
    model's own next step. No key, token or request header is logged.

## Threat model, in short

What this is: a public demo that spends a small amount of money per run and shows made-up data. There is no
customer data, no account and nothing of value except the API key and the run budget.

| Risk | What stops or bounds it |
| --- | --- |
| Excess spending | Presets only, both caps, the cache, and the budget reserved before each call (guardrails 3 to 6). In this deployment the API key also sits in its own Console workspace with a monthly spend limit. |
| Another site or a script uses up the day's runs so real visitors are refused | The `Origin` and content-type check (guardrail 2). This stops other pages and casual scripts. It does not stop someone who forges the header from their own machine. For them the per-visitor caps apply: with the defaults one address gets 12 runs an hour and 20 a day, so one address cannot use up a day's 40 on its own. Someone with two or more addresses still could. They could not pass the budget. |
| A visitor fakes their address to dodge the per-visitor cap | The address is read from `x-forwarded-for`, which Vercel overwrites with the connecting address. This holds on Vercel with nothing in front of it. Behind another proxy it would need revisiting. |
| Prompt injection | No visitor text reaches the model. The request is built from a preset, and the tools return fixed made-up data. |
| The model gives a wrong or unsafe answer | It is checked by code against the reference before the page shows it (guardrail 11). A failed run is hidden and logged. |
| The key leaks | It lives only in the host's environment, is sent only to api.anthropic.com, and is never returned or logged (guardrail 9). |
| The MCP endpoint is called directly | It needs its own token, and it only reads made-up data (guardrail 12). |

Known limits:

- The worst-case cost assumes at most 30,000 input tokens for a run. That is an assumption, not something the API
  enforces. The run timed on Dec 20, 2026 used 6,927 input tokens. A run that answered is always counted at its
  real cost.
- When a limit refuses a request, what was reserved for it is handed back in a second step. Between the two steps
  another request can be refused that would have fitted. The error is always on the side of refusing.
- A hidden run is only visible in the host's logs, which name the checks it failed. There is no report of how
  often live runs fail the checks.
- Requests for the same preset that arrive together, before the first answer has been stored, each call the
  model. The caps and the budget bound it.
- `GET /api/status` reads the store once on every call and is not cached, so a crawler hitting it uses store
  requests. So does a `POST /api/run` with a forged allowed origin: it reads the off switch and the cache before
  any cap, and a replay from the cache is served without touching the caps. If the store's quota ran out, both
  routes would answer 503 and nothing would run.
- The reason the model writes is checked for approval wording only. Its numbers are checked where the model
  reports them as numbers, not where it repeats them in that sentence.

## Layout

| Path | What's in it |
| --- | --- |
| `src/app.ts` | Entry point. Reads the environment and wires the real dependencies. Vercel starts here. |
| `src/routes.ts` | The four routes. |
| `src/claude.ts` | The system prompt, the Claude request and the trace builder. |
| `src/verify.ts` | What "verified" means, as code. |
| `src/config.ts` | Every setting, read from environment variables. |
| `src/limits.ts` | Counters, the budget reservation and the store adapters. |
| `src/log.ts` | Structured log lines. |
| `src/mcp.ts`, `src/lookups.ts` | The MCP server and its four lookups. |
| `src/reference.ts`, `src/engine.ts` | The made-up data and the reference calculation. |
| `src/tests-data.ts`, `test/` | The test requests and the automated tests. |
| `.github/workflows/ci.yml` | Typecheck, lint and tests on every pull request and every push to `main`. |

## Environment variables

| Name | Needed | Notes |
| --- | --- | --- |
| `LIVE_ENABLED` | to go live | `true` turns live runs on. Leave unset until everything else is checked. |
| `ANTHROPIC_API_KEY` | to go live | Use a key from its own Console workspace with a monthly spend limit. Store it as a Secret in Vercel. |
| `MODEL` | to go live | The model ID to call. |
| `PRICE_IN_PER_MTOK`, `PRICE_OUT_PER_MTOK` | to go live | That model's prices in USD per million tokens, from Anthropic's pricing page. The budget guard refuses to run without them. |
| `MCP_PUBLIC_URL` | to go live | `https://<your-deployment>/api/mcp` |
| `MCP_TOKEN` | to go live | A long random string. Also sent to Anthropic as the connector's `authorization_token`. |
| `VISITOR_SALT` | to go live | A long random string. The key for the visitor hash. |
| `ALLOWED_ORIGINS` | to go live | Comma-separated origins allowed to start a run, for example `https://mikebaylis.com`. |
| `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, or `KV_REST_API_URL` and `KV_REST_API_TOKEN` | to go live | The durable store for counters, cache and the off switch. Either pair works. The second pair is what the Upstash integration in the Vercel Marketplace sets. |
| `ADMIN_TOKEN` | for the off switch | A different long random string. Without it the admin route refuses every request. |
| `MONTHLY_BUDGET_USD`, `PER_IP_PER_HOUR`, `PER_IP_PER_DAY`, `PER_DAY`, `CACHE_MINUTES`, `MAX_TOKENS`, `INPUT_TOKEN_CEILING`, `MODEL_TIMEOUT_SECONDS` | optional | Defaults: 30, 12, 20, 40, 10, 2000, 30000, 60. Each must be a number above zero. Anything else keeps live runs off, and the status says `"reason":"bad_setting"`. |
| `ANTHROPIC_VERSION`, `ANTHROPIC_BETA` | optional | Defaults `2026-10-21` and `mcp-client-2025-11-20`. Both were checked against Anthropic's docs on 2026-12-20. |

Never commit a key or token. `.env*` files are ignored by git.

## Run the checks

Needs Node 22.

```
npm install
npm run check
```

That runs the typecheck, the linter and the tests. The tests use a stand-in for the Claude API and for the store,
so they need no key and cost nothing.

One more test file runs the store adapter and the limits against a real Upstash database. It is skipped unless
you give it a throwaway database:

```
TEST_UPSTASH_URL=https://... TEST_UPSTASH_TOKEN=... npm test -- upstash.integration
```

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

- All five presets were run live. Two (SPR-119 and SPR-123) failed their first live run: the model's decisions were
  right, but its result label and role name did not match the reference word for word, so the server hid both runs.
  Pull request #3 made `get_rules` return the result and the role for each check (`outcome_by_check`, `roles`), and
  both then passed. One later run was hidden because a rule line said "0.30": the model repeated it in its next
  step, and the check read it as a price. Pull request #4 changed it to "30%".
- On the resulting deployment (860b4fc), 25 fresh live runs, five of each preset and 10 minutes apart so none came
  from the cache, all passed the server's check. Each result and role matched the reference. Runs took 3.7 to 10.6
  seconds and cost about 2.3 cents each.
- The Upstash adapter against the real database: counters, cache and expiries were read and written.

Not confirmed:

- How often live runs are hidden over a longer period. The host's logs are the only record.
- `discount_limits` in `get_rules` still says "over 0.30" for the Vice President. No live preset goes to the Vice
  President, so it has not caused a hidden run.
- The limits and the budget under many requests at once are tested against an in-memory store. The same tests
  against a real Upstash database are written (`test/upstash.integration.test.ts`) and have not been run.
- The automated tests call neither the Claude API nor a real store.

## Sources (checked 2026-12-20)

- MCP connector: https://platform.claude.com/docs/en/agents-and-tools/mcp-connector
- API versions: https://platform.claude.com/docs/en/api/versioning
- Workspaces and spend limits: https://platform.claude.com/docs/en/manage-claude/workspaces
- Hono on Vercel: https://vercel.com/docs/frameworks/backend/hono
- Vercel Functions limits: https://vercel.com/docs/functions/limitations
- Vercel request headers: https://vercel.com/docs/headers/request-headers
- Upstash Redis on Vercel: https://upstash.com/docs/redis/howto/vercelintegration

## Licence

MIT. See `LICENSE`.
