# Architecture — Twiggy Genie (Phase 1 & Phase 2)

## Request Flow

```mermaid
flowchart LR
  Web["Web UI / curl"] --> Rest["REST Routes (src/app/api/*)"]
  Agent["External AI Agent / MCP Inspector"] --> McpRoute["MCP Route (src/app/mcp/route.ts)"]
  McpRoute --> Bearer["Bearer Auth Only (getUserIdFromBearer)"]
  McpRoute --> McpLayer["MCP Layer (src/mcp/server.ts, schemas.ts, tools/*)"]
  Rest --> Auth["Cookie JWT or Bearer Auth"]
  Rest --> Zod["Zod 4 Strict Validation"]
  McpLayer --> Domain["Domain Layer (src/domain/*)"]
  Zod --> Domain
  Domain --> Rules["Pure Safety Rules (rules.ts, hours.ts, geo.ts)"]
  Domain --> Queries["Query Layer (src/db/queries/*)"]
  Queries --> Models["Mongoose Models (src/db/models/*)"]
  Models --> Mongo[("MongoDB Atlas / Replica Set")]
```

**Layer rule:**
- REST: `route handler → domain function → query`.
- MCP: `/mcp route (bearer auth + CORS) → tool handler (input validation + snake_case mapping) → single domain function → query`.
- Neither REST routes nor `src/mcp/*` contain business rules, safety rules, or database queries. Every user-scoped query filters explicitly by `userId`.

## Data Model

| Collection | Key / Indexes | Notes |
| --- | --- | --- |
| `users` | `email` (unique) | Stores email and bcrypt `passwordHash` only |
| `profiles` | `userId` (unique) | Diet, normalized allergens, integer budget, city, address, `lat`/`lng` |
| `apiTokens` | `tokenHash` (unique), `userId` | SHA-256 hash of 32 random bytes; plaintext shown once; `revokedAt` for revocation |
| `restaurants` | `_id` (`R001`–`R120`), `city` | `description` has `select: false` and is excluded from all projections and mappers |
| `dishes` | `_id` (`D0001`–`D3000`), `restaurantId` | Preserves dataset IDs; `spiceLevel` allows `0–5` |
| `carts` | `userId` (unique) | Single restaurant per cart, additive `excludeAllergens[]`, items `{ dishId, quantity }` |
| `confirmations` | `_id` (random base64url), `userId` | SHA-256 `cartHash`, `total`, `expiresAt` (5 min), `usedAt` |
| `orders` | `userId`, `confirmationId` (unique) | Immutable price/item snapshot, `etaMinutes`, `placedAt`, `cancelledAt` |
| `rateLimits` | `key` (unique), `expiresAt` (TTL `0s`) | Serverless-safe rate limiting buckets |

## MCP Server Architecture

- **Stateless Streamable HTTP (`mcp-handler` 2.x + `@modelcontextprotocol/server` 2.x):** Every request to `/mcp` authenticates via `Authorization: Bearer <token>`, creates a per-request handler closed over the verified `userId`, and requires no Redis or sticky sessions.
- **CORS & compatibility:** Handles `OPTIONS` preflight and returns CORS headers (including `Mcp-Session-Id` and `MCP-Protocol-Version`) on every response including `401`. No cookie auth is accepted on `/mcp`.
- **Dual outputs:** Every successful tool call returns both `structuredContent` (validated snake_case JSON) and short readable `content[0].text` for text-only clients. Errors return `isError: true` with `code`, `message`, safe `details`, and actionable `next_step` guidance.
- **Forgiving inputs, strict safety:** `src/mcp/schemas.ts` trims/uppercases IDs, accepts trimmed numeric strings (`"2"` → `2`), and ignores unknown extra fields, while **never** guessing IDs or loosening any diet, allergen, price, hours, or confirmation rule in `src/domain`.

## Safety & Design Trade-offs

1. **Prompt-injection isolation:** Restaurant `description` is stored in MongoDB for dataset completeness but marked `select: false`, excluded from query projections, and omitted by the explicit `toPublicRestaurant()` mapper. No raw Mongoose document is ever returned by REST or MCP.
2. **Allergen handling without silent drops:** Entries are split on commas, `"and"`, and `"&"` before stripping natural-language wrappers (`"allergy"`, `"-free"`, `"no "`). Known aliases normalize to the 7 dataset allergens (`dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`). `"seafood"` maps to `shellfish` + dish-name `"fish"`; `cashew`/`almond`/`walnut` map to `tree_nut` + name checks; `paneer`/`curd`/`cheese`/`butter`/`ghee` map to `dairy` + name checks. Unknown allergens are retained and checked against both `dish.allergens` and `dish.name`.
3. **Time-dependent functions take `now`:** Opening-hours checks (`Asia/Kolkata`, start included, end excluded, overnight ranges like `18:00-02:00`), confirmation expiry, order tracking timelines, and cancellation windows all accept `now: Date` for deterministic testing (no production clock override exists).
4. **ETA assumption (`20 km/h`):** `ETA = ceil(prepMinutes + (haversineKm / 20) * 60)`. Cart ETA uses the largest `prepMinutes` among items in the cart. `20 km/h` approximates urban courier speed with traffic.
5. **Transaction-backed order placement:** `placeOrder` runs inside a MongoDB multi-document transaction with **sequential awaits** (no `Promise.all` inside a transaction) and bounded retry on transient `WriteConflict` errors. It verifies confirmation ownership, expiry, cart hash, restaurant hours, diet/allergen rules, and large-order acknowledgement (`> ₹2000`) *before* claiming the confirmation with an atomic `findOneAndUpdate`, ensuring parallel calls produce exactly one order and unacknowledged large orders leave the confirmation usable.
6. **External agent confirmation limit (honest trade-off):** The server **cannot cryptographically prove that a human said "yes"** to an external MCP agent. The `confirmation_id` proves that `preview_order` ran and cryptographically bound the exact cart hash, unit prices, total, and address for 5 minutes; and `acknowledge_large_order` forces a second explicit parameter for totals above ₹2,000. All diet, allergen, hours, price, and isolation rules remain strictly enforced in server code regardless of agent behavior.
7. **Status without workers:** Order status is derived deterministically from `now - placedAt` (`<1m PLACED`, `<2m ACCEPTED`, `<5m PREPARING`, `<8m OUT_FOR_DELIVERY`, else `DELIVERED`). Cancellation uses a single atomic conditional update scoped to `userId` and `placedAt > now - 2 min`.
8. **Serverless-safe rate limiting:** Fixed-window buckets in MongoDB with a TTL index avoid broken in-memory rate limits on Vercel serverless functions.
