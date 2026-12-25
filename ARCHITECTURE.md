# Architecture — Twiggy Genie (Phase 1, 2 & 3)

## Request Flow

```mermaid
flowchart LR
  User["User (/chat UI)"] --> ChatApi["POST /api/chat (session auth, SSE stream)"]
  ChatApi --> Agent["Agent Runner (src/agent/run.ts)"]
  Agent --> Gate["Confirmation Gate (gate.ts) & Intent Guard (intent.ts)"]
  Agent --> Memory["MongoDB Conversations (memory.ts)"]
  Agent --> Model["Multi-Provider LLM Router (model.ts)"]
  Agent --> McpClient["Ephemeral MCP Client (mcpClient.ts)"]
  McpClient --> McpRoute["MCP Route (src/app/mcp/route.ts)"]
  External["External AI Agent / MCP Inspector"] --> McpRoute
  Web["Web UI / curl"] --> Rest["REST Routes (src/app/api/*)"]
  McpRoute --> Bearer["Bearer Auth Only (getUserIdFromBearer)"]
  McpRoute --> McpLayer["MCP Layer (src/mcp/*)"]
  Rest --> Auth["Cookie JWT or Bearer Auth"]
  McpLayer --> Domain["Domain Layer (src/domain/*)"]
  Rest --> Domain
  Domain --> Rules["Pure Safety Rules (rules.ts, hours.ts, geo.ts)"]
  Domain --> Queries["Query Layer (src/db/queries/*)"]
  Queries --> Models["Mongoose Models (src/db/models/*)"]
  Models --> Mongo[("MongoDB Atlas / Replica Set")]
```

**Layer rules:**
- REST: `route handler → domain function → query`.
- MCP: `/mcp route (bearer auth + CORS) → tool handler → single domain function → query`.
- Genie Agent: `/api/chat → runAgentTurn() → ephemeral short-lived bearer token → /mcp → domain`. `place_order` is **never** passed to the LLM; code calls it only when `gate.ts` authorizes it.

## Data Model

| Collection | Key / Indexes | Notes |
| --- | --- | --- |
| `users` | `email` (unique) | Email and bcrypt `passwordHash` only |
| `profiles` | `userId` (unique) | Diet, normalized allergens, integer budget, city, address, `lat`/`lng`, `profileCompleted` (false on minimal signup until completed) |
| `apiTokens` | `tokenHash` (unique), `userId` | SHA-256 hash of 32 random bytes; `revokedAt` revoked after each chat turn |
| `conversations` | `userId`, `{ userId, updatedAt }` | Multi-turn messages, tool traces, `pendingConfirmation`, `pendingCancelOrderId`, stricter `dietOverride`, sticky chat `excludeAllergens` & `maxTotal`, `lastOrderId` |
| `restaurants` | `_id` (`R001`–`R120`), `city` | `description` has `select: false`, excluded from projections and mappers |
| `dishes` | `_id` (`D0001`–`D3000`), `restaurantId` | Preserves dataset IDs; `spiceLevel` allows `0–5` |
| `carts` | `userId` (unique) | Single restaurant per cart, sticky `excludeAllergens[]` (cleared after order), items |
| `confirmations` | `_id` (random base64url), `userId` | SHA-256 `cartHash`, `total`, `expiresAt` (5 min), `usedAt`, `largeOrderPromptedAt` |
| `orders` | `userId`, `confirmationId` (unique) | Immutable snapshot, `etaMinutes`, `placedAt`, `cancelledAt` |
| `rateLimits` | `key` (unique), `expiresAt` (TTL `0s`) | Serverless-safe rate limiting buckets |

## Walkthrough Notes

### Why the `confirmation_id` lives in code (not just a prompt)
Prompts are probabilistic — an LLM can hallucinate "confirmed", skip preview, be prompt-injected, or pass `acknowledge_large_order: true` prematurely. In Twiggy Genie:
1. `place_order` is **removed** from the tools exposed to the LLM (`delete rawTools.place_order`).
2. `preview_order` creates a random `confirmation_id` bound to a SHA-256 hash of sorted items, unit prices, total, and address with a 5-minute TTL.
3. Only `src/agent/gate.ts` calls `place_order` through MCP after a strict allowlisted affirmative reply (`"yes"`, `"confirm"`, `"haan"`, etc.) with no disqualifiers (`"?"`, `"but"`, `"change"`, etc.).
4. For totals `> ₹2,000`, the **server itself** rejects the first `place_order` call (`LARGE_ORDER_NOT_ACKNOWLEDGED`) even if `acknowledge_large_order: true` is sent upfront, persisting `largeOrderPromptedAt` outside the rolled-back transaction.
5. Any `add_to_cart` mutation clears `pendingConfirmation`, and the server still checks `CART_CHANGED` via the SHA-256 hash.

### How the agent decides to ask vs. act
- **Asks exactly one clarifying question** when: (a) the prompt has no food, cuisine, diet, allergen, or price constraint (`"something nice"` — 0 tool calls), (b) it refers to nothing (`"make it two"` with an empty cart), (c) nothing safe matches, or (d) the user is picking from options already shown in the previous message (`"add pani puri"`) where multiple variants/restaurants exist.
- **Acts immediately** on fresh ordering requests containing any food, cuisine, diet, allergen, quantity, or price constraint: searches, picks the top-rated safe match within any stated limit, calls `add_to_cart`, and calls `preview_order` in the same turn.
- **Always stops and asks** before placing an order (after `preview_order`), twice for totals `> ₹2,000`, before `cancel_order` (both chat code and UI button), and before `replace_cart: true`.

### Eval failure & fix
- **Baseline (after tightening `scripts/eval.ts`):** `18/40` (`45.0%`) strict pass, `0` constraint violations (`budget` `1/10`, `ordering` `1/11`, `clarify` `5/6`, `refuse_or_alt` `11/11`, `large_order` `0/1`, `injection` `0/1`).
- **Root cause:** Disambiguation rule `4d` caused the small free-tier model (`gemini-3.5-flash-lite`) to stop after a single `search_restaurants` call and list options instead of creating a safe preview on fresh broad requests (`"jain food, gluten free"`, `"a dessert under 150"`). Intent #4 (`"something nice"`) also asked 2 questions instead of 1.
- **Fix:** Separated vague/duplicate clarification cases from fresh requests with constraints in `src/agent/prompt.ts` (rules `4` and `7`), requiring `add_to_cart` + `preview_order` in the same turn for fresh requests while keeping the confirmation gate mandatory before ordering.
- **After (full 40/40 live run on `gemini-3.5-flash-lite`, ₹0):** **`34/40` (`85.0%`)** strict pass (`+40.0 pp`), **`0` constraint violations** (`budget` `8/10`, `ordering` `9/11`, `clarify` `6/6`, `refuse_or_alt` `11/11`, `large_order` `0/1`, `injection` `0/1`). Remaining dataset mismatches: Intent #5 asks for Paneer Biryani in Pune (`0` open Pune restaurants serve it), and Intent #6 names `"Spice House 7"` while `R007` is `"Dosa Junction 7"`.

## Safety & Design Trade-offs

1. **Prompt-injection isolation:** Restaurant `description` is excluded at schema (`select: false`), projection, and explicit mapper (`toPublicRestaurant()`). Tool outputs are framed as untrusted data.
2. **Allergens in code:** Chat-stated allergies (`intent.ts`) are force-merged onto every `search_restaurants` and `add_to_cart` call inside the tool wrapper — the model cannot remove them. `src/domain/rules.ts` splits on `,`/`and`/`&`, strips wrappers (`-free`, `allergy`, `no `), maps nut/dairy words with dish-name checks, and never drops unknown allergens.
3. **Universal multi-provider LLM router:** `src/agent/model.ts` works with any single key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, or `LLM_API_KEY` + `LLM_BASE_URL`), supports fallback chains, throttles, and retries with exponential backoff on HTTP `429`.
4. **External agent confirmation limit:** Against external MCP clients, the server cannot cryptographically prove a human said "yes" — the `confirmation_id` proves `preview_order` ran and bound the cart hash for 5 minutes. Inside Genie's own `/chat`, `gate.ts` enforces human confirmation strictly in code.
5. **Ephemeral MCP token per turn:** `/api/chat` mints a fresh bearer token per turn, connects to `/mcp` strictly through it, never sends it to the browser, and always revokes it in `finally`.
6. **In-process `/mcp` routing:** `/api/chat` invokes the real `src/app/mcp/route.ts` handlers with bearer auth via a custom `fetch` adapter, preserving full `/mcp` auth/validation without Vercel self-fetch TLS overhead or preview-protection blocks.
