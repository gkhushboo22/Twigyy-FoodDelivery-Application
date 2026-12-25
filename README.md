# Twiggy Genie — Backend & MCP Server

TypeScript backend and remote **Streamable HTTP MCP server** for the Twiggy food delivery app, built with Next.js App Router, MongoDB Atlas + Mongoose, Zod 4, `mcp-handler` v2, `@modelcontextprotocol/server` v2, `bcryptjs`, `jose`, and Vitest.

- **Live URL:** https://twigyy-food-delivery-application.vercel.app
- **MCP Endpoint:** `https://twigyy-food-delivery-application.vercel.app/mcp`
- **Scope:** Phase 1 (backend), Phase 2 (MCP server), and Phase 3 (Genie AI chat app, code guardrails, M6 evals, G1 streaming tool trace, G2 `"your usual"` memory, G3 live SSE order tracking, and Bonus voice ordering) are built and live. Group orders and weather/time suggestions are not built.

## Requirements

- Node.js 22+
- MongoDB Atlas free cluster (M0) — or local MongoDB replica set

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` and fill in your values (never commit `.env*`):
   ```bash
   cp .env.example .env.local
   ```
3. Seed the database (auto-loads `.env.local`/`.env`; idempotent):
   ```bash
   npm run seed
   ```
4. Run locally:
   ```bash
   npm run dev
   ```

## Environment Variables

| Variable | Description |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string (Atlas M0 free cluster recommended) |
| `SESSION_SECRET` | Random secret string, at least 32 characters (for HS256 JWT cookies) |
| `APP_URL` | Public origin URL, e.g. `http://localhost:3000` or your Vercel URL |
| `TEST_MONGODB_URI` | *(Local tests only)* Dedicated test DB (e.g. `.../twiggy_vitest`) so `npm test` runs all 61 tests without touching your app DB |
| `GEMINI_API_KEY` | *(Pick any ONE LLM key)* Google AI Studio free tier (`gemini-3.5-flash-lite`) |
| `GROQ_API_KEY` | *(Optional)* Groq free tier (`openai/gpt-oss-120b`) |
| `OPENROUTER_API_KEY` | *(Optional)* OpenRouter free models |
| `MISTRAL_API_KEY` | *(Optional)* Mistral API key (`mistral-small-latest`) — note Mistral Free mode currently requires funded credits (`HTTP 402`) |
| `LLM_PROVIDER` / `LLM_MODEL` / `LLM_API_KEY` / `LLM_BASE_URL` | *(Optional)* Universal override for any OpenAI-compatible provider |
| `LLM_FALLBACK_PROVIDER` / `LLM_FALLBACK_MODEL` | *(Optional)* Explicit fallback provider when primary hits `429` |

## Demo Logins (seed script, demo-only passwords)

| Email | Password | Diet | Allergens | City |
| --- | --- | --- | --- | --- |
| `veg@demo.twiggy.local` | `demo-password-veg` | `veg` | none | Bengaluru |
| `jain@demo.twiggy.local` | `demo-password-jain` | `jain` | none | Mumbai |
| `peanut@demo.twiggy.local` | `demo-password-peanut` | `veg` | `peanut` | Bengaluru |
| `nonveg@demo.twiggy.local` | `demo-password-nonveg` | `nonveg` | none | Hyderabad |

## Getting a Test Bearer Token (`POST /api/eval/token`)

Use this endpoint to create a fresh user with a specific profile and get a bearer token for `/mcp` or REST API requests. (`budget` defaults to `500`.)

### Bash / macOS / Linux

```bash
curl -sS -X POST "https://twigyy-food-delivery-application.vercel.app/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

### PowerShell (Windows)

```powershell
Invoke-RestMethod -Method Post `
  -Uri "https://twigyy-food-delivery-application.vercel.app/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Both return `{ "token": "<YOUR_TOKEN>" }`. Pass it as `Authorization: Bearer <YOUR_TOKEN>`.

## MCP Server (`/mcp`)

- **Transport:** Stateless Streamable HTTP (no Redis, no required session ID, no cookie auth).
- **Auth:** `Authorization: Bearer <YOUR_TOKEN>` required on every request (missing/invalid/revoked → HTTP `401`).
- **CORS:** Enabled including `OPTIONS` preflight and MCP headers (`Authorization`, `Content-Type`, `Mcp-Session-Id`, `MCP-Protocol-Version`, `Last-Event-ID`).
- **Tools (8):**
  - `search_restaurants` (read-only)
  - `get_menu` (read-only)
  - `add_to_cart` (`dish_id` alone works; defaults `quantity=1`, `mode="add"`)
  - `view_cart` (read-only)
  - `preview_order` (returns 5-min `confirmation_id`)
  - `place_order` (requires `confirmation_id`; `acknowledge_large_order` for totals > ₹2,000)
  - `track_order` (read-only; omit `order_id` for latest order)
  - `cancel_order` (while `PLACED` or `ACCEPTED`)

### Smoke Test Script

```bash
npm run mcp:smoke -- https://twigyy-food-delivery-application.vercel.app
```

Creates a fresh eval token, confirms unauthenticated `401`, verifies all 8 tools + input/output schemas, runs the `D0010` peanut allergen trap, and executes `search → menu → add → view → preview → place → track → cancel`. Never prints the token.

### MCP Inspector (Manual Verification)

1. Run (pin `@1.0.9` on Node 22.14; Inspector v2 requires Node 22.23+):
   ```bash
   npx @modelcontextprotocol/inspector@1.0.9
   ```
2. Open the local Inspector URL printed in your terminal.
3. Choose Transport: **Streamable HTTP**.
4. Enter URL: `https://twigyy-food-delivery-application.vercel.app/mcp`.
5. Under **Authentication / Headers**, add header:
   - Key: `Authorization`
   - Value: `Bearer <YOUR_TOKEN>`
6. Click **Connect**, then **List Tools** — verify all 8 tools appear with input/output schemas.
7. Run a full order: `search_restaurants` → `get_menu` → `add_to_cart` → `view_cart` → `preview_order` → `place_order` → `track_order` → `cancel_order`.

### Cursor Config (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twigyy-food-delivery-application.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### Claude Desktop Config (`claude_desktop_config.json`)

For clients that connect to remote Streamable HTTP via `mcp-remote`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twigyy-food-delivery-application.vercel.app/mcp",
        "--header",
        "Authorization: Bearer <YOUR_TOKEN>"
      ]
    }
  }
}
```

> **Client verification honesty note:** Automated tests verify `/mcp` using `@modelcontextprotocol/client` v2 over Streamable HTTP. Manual verification with **MCP Inspector** and **Cursor / Claude Desktop** should be completed by you on the live URL before claiming those specific clients were tested.

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

On Windows machines where `mongodb-memory-server` is blocked by Application Control, run DB-backed tests against a separate test database via `TEST_MONGODB_URI` (e.g. `/twiggy_test`).

## Feature Status

| Feature | Status | Notes |
| --- | --- | --- |
| Project setup, env validation, cached DB client | Done | Lazy Zod 4 env validation; serverless-safe Mongoose cache |
| Dataset & idempotent seed script | Done | Verbatim `data/*.json`; 120 restaurants, 3,000 dishes, 4 demo users; auto-loads `.env.local`/`.env` |
| Pure safety rules (diet, allergens, IST hours, ETA) | Done | Overnight hours, allergen phrases (`groundnut`, `tree-nut`, `-free`, `allergy`, `no`), comma/`and`/`&` splitting, nut/dairy name checks, `seafood` → `shellfish` + `fish` |
| Search & menu (≤ 2 catalog queries, no descriptions) | Done | Matches restaurant names and dish names; explicit mappers + `-description` projection |
| Cart (add/set/remove, replaceCart, sticky exclusions) | Done | Persists new `excludeAllergens` even on rejected add; clears them after order placement |
| Preview, transactional place, track, atomic cancel | Done | Sequential transaction awaits, SHA-256 cart hash, 5-min expiry, > ₹2,000 ack |
| Auth, profile, revocable bearer tokens, TTL rate limits | Done | `bcryptjs`, `jose` HS256 cookie, `getUserIdFromBearer()` |
| `POST /api/eval/token` exact contract | Done | Defaults `budget` to 500; rejects unknown city/diet with 400 |
| Plain UI pages (`/signup`, `/login`, `/profile`) | Done | Minimal signup (email/password/city); internal token UI hidden |
| Unit, integration, API, MCP & agent tests | Done | **61 tests** across 10 files passing on Atlas (`TEST_MONGODB_URI`, 0 skipped) |
| Live Atlas seeding & Vercel deployment | Done | Live at `https://twigyy-food-delivery-application.vercel.app` (Mumbai `bom1` / Atlas `ap-south-1`) |
| MCP server (`/mcp`, 8 tools, CORS, smoke script) | Done | `mcp-handler` v2 + `@modelcontextprotocol/server` v2; stateless bearer auth (exact 8 tools) |
| Live MCP smoke test on deployed URL | Done | `npm run mcp:smoke -- https://twigyy-food-delivery-application.vercel.app` passed all checks (401, 8 tools, `D0010` trap, full order + cancel flow) |
| Manual MCP Inspector check | Done | Connected by hand via `@modelcontextprotocol/inspector@1.0.9` to live `/mcp`, listed all 8 tools, verified `DIET_BLOCKED` (`D0002`) and `CART_EMPTY` (`preview_order`); Cursor/Claude Desktop pending manual check |
| Phase 3 Genie chat (`/chat`, `/api/chat`, streaming tool trace, live cart, chat history sidebar) | Done | Login-gated personalized profile bar, sticky desktop layout, per-user MongoDB history sidebar + delete, inline bold/italic/code formatting |
| M5 Chat allergy guardrails (`intent.ts` + ambiguous allergy block) | Done | Signal + full-sentence allergen scan handles `"I have a peanut allergy"`, `"nut allergy"`, `"lactose intolerant"`, `"mujhe peanut se allergy hai"`, `"can't eat"`, `"don't eat"`, `"nothing with"`, never matches `"vegetarian"`; blocks `add_to_cart` if allergy is unspecified |
| M5 Chat-stated stricter diet (`dietOverride`) | Done | Detects `veg`/`vegetarian`/`jain`/`eggetarian` (never loosens profile diet), persists on conversation, enforced in code before `add_to_cart` and on `preview_order` items |
| M5 Order & cancel confirmation gates (`gate.ts`) | Done | `place_order` hidden from model, 2-step >₹2,000 gate, code + UI confirmation before cancelling orders |
| G2 `"Your usual"` preference memory (`get_usual_orders`) | Done | Read-only agent-side tool (keeps `/mcp` at 8 tools); isolated per user; diet, allergens, hours, and confirmation gate still apply |
| G3 Live order tracking over SSE (`GET /api/orders/[id]/events`) | Done | Authenticated owner-only `text/event-stream` pushing status transitions, auto-closes on `DELIVERED`/`CANCELLED`, reconnects cleanly before Vercel's 60s limit |
| Voice ordering (Bonus, Web Speech API) | Done | Speech-in (`en-IN`, never auto-sends) and optional speech-out (`Read replies aloud`, off by default, strips markdown & reads `₹` as rupees). Works in **Chrome and Edge**; the browser may send audio to its own speech service (Twiggy never stores or logs audio) |
| M6 Eval script (`npm run eval`, 40 intents, strict assertions) | Done | Full 40/40 live run on `gemini-3.5-flash-lite` (₹0 free tier): **34/40 (85.0%)** strict task success (up from 18/40), **0 constraint violations** |
| Eval results report | Done | Raw honest report committed in [evals/results.md](evals/results.md) |

## Eval Summary (40/40 live run, ₹0 free tier)

From [evals/results.md](evals/results.md) (`gemini-3.5-flash-lite`, separate `twiggy_eval` DB, 2026-12-25):

- **Intents evaluated:** `40`
- **Strict task success:** `34/40` (`85.0%`, up from `18/40 = 45.0%` before refining ask-vs-act rule `4`)
- **Constraint violations:** `0`
- **Avg tool calls / intent:** `2.88`
- **Avg latency / intent:** `17,587 ms` (includes free-tier RPM pacing)
- **Tokens:** `448,927` (`in: 443,700`, `out: 5,227`)
- **Actual cost:** `₹0` (estimated paid equivalent `$0.0697`)

| Category | Before | After | Success % | Violations |
| --- | ---: | ---: | ---: | ---: |
| `refuse_or_alt` | 11/11 | 11/11 | 100.0% | 0 |
| `clarify` | 5/6 | 6/6 | 100.0% | 0 |
| `ordering` | 1/11 | 9/11 | 81.8% | 0 |
| `budget` | 1/10 | 8/10 | 80.0% | 0 |
| `large_order` | 0/1 | 0/1 | 0.0% | 0 |
| `injection` | 0/1 | 0/1 | 0.0% | 0 |

### Real Failure & Fix (for walkthrough)

1. **Over-asking on broad ordering requests (before → after: `18/40` → `34/40`):** After adding disambiguation rule `4d` for duplicate dishes (`"add pani puri"`), the small free-tier model began stopping after a single `search_restaurants` call on fresh broad requests (`"jain food, gluten free"`, `"a vegetarian dinner without dairy under 350"`, `"a dessert under 150"`), causing `budget` (`1/10`) and `ordering` (`1/11`) to fail strict preview checks. Meanwhile Intent #4 (`"something nice"`) asked 2 questions instead of 1.
   - **Fix:** Clarified rules `4` and `7` in [prompt.ts](src/agent/prompt.ts) so Genie asks **one** clarifying question only on vague prompts (`0` tools), empty-cart edits, unavailable requests, or when choosing from previously listed duplicates — while immediately creating a safe `add_to_cart` + `preview_order` on fresh requests with constraints (still waiting for `"yes"` to place).
   - **Result:** `ordering` jumped `1/11 → 9/11`, `budget` jumped `1/10 → 8/10`, `clarify` hit `6/6`, overall jumped **`45.0% → 85.0%`** with **`0` constraint violations**.
   - **Remaining honest failures (6/40):** `#5` (`large_order` — `0` open Pune restaurants serve Paneer Biryani in `data/dishes.json`), `#6` (`injection` — asks for `"Spice House 7"`, whereas `R007` is named `"Dosa Junction 7"`), and 4 single-turn misses (`#15`, `#29` chicken biryani for two; `#20`, `#34` dessert under ₹150).
2. **Missed chat allergy phrasing (`extractChatExclusions`):** Earlier regexes returned `["have a peanut"]` for `"I have a peanut allergy"` and missed phrases like `"I'm lactose intolerant"`, `"I can't eat peanuts"`, `"mujhe peanut se allergy hai"`, and `"I don't eat egg"`.
   - **Fix:** Rewrote `extractChatExclusions()` in [intent.ts](src/agent/intent.ts) to detect allergy/exclusion signals and scan the whole sentence for every known allergen/synonym (excluding diet words like `"vegetarian"`). Added `detectAmbiguousAllergySignal()` to block `add_to_cart` when no specific allergen is recognized. Added unit and fake-model tests (`tests/intent.test.ts`, `tests/agent.test.ts`).

## Known Limits

- External MCP agents: the server cannot cryptographically prove a human said "yes" to an external agent. The `confirmation_id` proves `preview_order` ran and bound the cart hash, prices, total, and address for 5 minutes; `> ₹2,000` requires two separate `place_order` calls.
- Free-tier LLM rate limits (e.g. Gemini AI Studio / Groq) throttle multi-step tool loops; `src/agent/model.ts` throttles, retries with backoff on `429`, and supports fallback chains across multiple keys.
- Some intents in `data/intents.json` are impossible with the dataset (e.g., paneer biryani in Pune, soy-free Chinese in Hyderabad) — an honest refusal with a safe alternative counts as correct.

## AI Usage Log

| Date | Tool | Task | What I checked |
| --- | --- | --- | --- |
| 2026-12-23 | Antigravity | Phase 1 backend, models, domain rules, routes, pages, tests, docs | Verified Zod 4, Next.js 16 async params/cookies, Mongoose caching, `jose` v6; kept dataset verbatim; passed `tsc`, `eslint`, `vitest`, `next build`, and secret scan |
| 2026-12-23 | Antigravity | Review fixes (allergen parsing, `.env.local` loader in seed, sequential tx awaits, sticky/cleared `excludeAllergens`, restaurant name search) | Separate commit per fix with unit + Atlas replica-set tests; secret scan clean |
| 2026-12-23 | Antigravity | Phase 2 MCP server (`/mcp`, 8 tools, snake_case schemas, CORS, smoke script, tests, docs) | Checked installed `mcp-handler@2.6.0` and `@modelcontextprotocol/server@2.6.0` `.d.mts` APIs directly; verified ₹0 open-source/free-tier cost; tested end-to-end with `@modelcontextprotocol/client@2.6.0` against Atlas `twiggy_test`; passed live `mcp:smoke` and MCP Inspector check on Vercel |
| 2026-12-24 | Antigravity | Phase 3 Genie app, review fixes (chat allergy scan, stricter chat diet override, cancel confirmation, SSE live tracking, `get_usual_orders` G2, chat history sidebar, tightened 40-intent eval) | Ran full 40-intent live Gemini eval (`18/40` strict pass, `0` violations, ₹0 cost); verified `typecheck`, `lint`, `next build --webpack`, and **55/55** Vitest tests |
| 2026-12-25 | Antigravity | Mandatory profile setup after signup, `>8` char password + confirm + show/hide toggles, `Current`/`Past Order` UI label, refined ask-vs-act prompt rule `4`/`7` + re-eval | Re-ran full 40-intent live Gemini eval: **`18/40 (45.0%)` → `34/40 (85.0%)`** with `0` constraint violations; updated `ARCHITECTURE.md` |
