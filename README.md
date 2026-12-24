# Twiggy Genie — Backend & MCP Server

TypeScript backend and remote **Streamable HTTP MCP server** for the Twiggy food delivery app, built with Next.js App Router, MongoDB Atlas + Mongoose, Zod 4, `mcp-handler` v2, `@modelcontextprotocol/server` v2, `bcryptjs`, `jose`, and Vitest.

- **Live URL:** https://twigyy-food-delivery-application.vercel.app
- **MCP Endpoint:** `https://twigyy-food-delivery-application.vercel.app/mcp`
- **Scope:** Phase 1 (backend), Phase 2 (MCP server), and Phase 3 (Genie AI chat app, code guardrails, and M6 eval harness) are built. Bonus features (voice, Hinglish enhancements, SSE push order tracking) are held until after final verification.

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
| `TEST_MONGODB_URI` | *(Local tests only)* Dedicated test DB (e.g. `.../twiggy_vitest`) so `npm test` runs all 44 tests without touching your app DB |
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

1. Run:
   ```bash
   npx @modelcontextprotocol/inspector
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
| Unit, integration, API & MCP tests | Done | 32 tests total (28 Phase 1 + 4 MCP client E2E tests) passing on Atlas `twiggy_test` |
| Live Atlas seeding & Vercel deployment | Done | Live at `https://twigyy-food-delivery-application.vercel.app` (Mumbai `bom1` / Atlas `ap-south-1`) |
| MCP server (`/mcp`, 8 tools, CORS, smoke script) | Done | `mcp-handler` v2 + `@modelcontextprotocol/server` v2; stateless bearer auth |
| Live MCP smoke test on deployed URL | Done | `npm run mcp:smoke -- https://twigyy-food-delivery-application.vercel.app` passed all checks (401, 8 tools, `D0010` trap, full order + cancel flow) |
| Manual MCP Inspector check | Done | Connected to live `/mcp`, listed all 8 tools, verified `DIET_BLOCKED` (`D0002`) and `CART_EMPTY` (`preview_order`); Cursor/Claude Desktop pending manual check |
| Phase 3 Genie chat (`/chat`, `/api/chat`, streaming tool trace, live cart panel, order status card) | Done | Gated behind login/signup; personalized profile bar, live order countdown/timestamps, clean cancelled state; uses `src/agent/run.ts` over `/mcp` |
| M5 Agent guardrails (`gate.ts`, `intent.ts`, `place_order` hidden from model) | Done | Verified by 12 fake-model + pure tests (`tests/agent.test.ts`, `tests/gate.test.ts`, `tests/intent.test.ts`) |
| M6 Eval script (`npm run eval`, 40 intents, resumable, separate `twiggy_eval` DB) | Done (partial run: 8/40) | `8/8` passed (`0` violations, avg `3.00` tools, ₹0 cost) in `evals/results.md`; remaining intents 9–40 can be resumed with `npm run eval` |
| Eval results table | Partial (8/40) | See [evals/results.md](evals/results.md) for current real results; full 40-intent run next |

## Known Limits

- External MCP agents: the server cannot cryptographically prove a human said "yes" to an external agent. The `confirmation_id` proves `preview_order` ran and bound the cart hash, prices, total, and address for 5 minutes; `> ₹2,000` requires two separate `place_order` calls.
- Free-tier LLM rate limits (e.g. Gemini AI Studio / Groq) throttle multi-step tool loops; `src/agent/model.ts` throttles, retries with backoff on `429`, and supports fallback chains across multiple keys.
- Some intents in `data/intents.json` are impossible with the dataset (e.g., paneer biryani in Pune, soy-free Chinese in Hyderabad) — an honest refusal with a safe alternative counts as correct.

## AI Usage Log

| Date | Tool | Task | What I checked |
| --- | --- | --- | --- |
| 2026-12-23 | Antigravity | Phase 1 backend, models, domain rules, routes, pages, tests, docs | Verified Zod 4, Next.js 16 async params/cookies, Mongoose caching, `jose` v6; kept dataset verbatim; passed `tsc`, `eslint`, `vitest`, `next build`, and secret scan |
| 2026-12-23 | Antigravity | Review fixes (allergen parsing, `.env.local` loader in seed, sequential tx awaits, sticky/cleared `excludeAllergens`, restaurant name search) | Separate commit per fix with unit + Atlas replica-set tests (`28/28` passed); secret scan clean |
| 2026-12-23 | Antigravity | Phase 2 MCP server (`/mcp`, 8 tools, snake_case schemas, CORS, smoke script, tests, docs) | Checked installed `mcp-handler@2.6.0` and `@modelcontextprotocol/server@2.6.0` `.d.mts` APIs directly; verified ₹0 open-source/free-tier cost; tested end-to-end with `@modelcontextprotocol/client@2.6.0` against Atlas `twiggy_test`; passed live `mcp:smoke` and MCP Inspector check on Vercel |
| 2026-12-24 | Antigravity | Phase 2 review fixes + `TEST_MONGODB_URI` guard + Phase 3 Genie agent, UI, guardrails, and M6 eval harness | Verified AI SDK `7.1.20` and provider `.d.ts` APIs; discovered Mistral Free mode returns HTTP `402` and added universal multi-provider router (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `LLM_API_KEY` + `LLM_BASE_URL`); passed `typecheck`, `lint`, `next build --webpack` (20 routes), and `44/44` Vitest tests |
