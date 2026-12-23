# Architecture — Twiggy Genie Phase 1

## Request Flow

```mermaid
flowchart LR
  Client["Web UI / curl / Future MCP Server"] --> Route["Next.js Route Handler (src/app/api/*)"]
  Route --> Auth["Auth (Cookie JWT or Bearer Token)"]
  Route --> Zod["Zod 4 Strict Validation"]
  Route --> Domain["Domain Layer (src/domain/*)"]
  Domain --> Rules["Pure Safety Rules (rules.ts, hours.ts, geo.ts)"]
  Domain --> Queries["Query Layer (src/db/queries/*)"]
  Queries --> Models["Mongoose Models (src/db/models/*)"]
  Models --> Mongo[("MongoDB Atlas / Replica Set")]
```

**Layer rule:** `route handler → domain function → query`. Route handlers never query the database or duplicate business rules. Every user-scoped query filters explicitly by `userId`.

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

## Safety & Design Trade-offs

1. **Prompt-injection isolation:** Restaurant `description` is stored in MongoDB for dataset completeness but marked `select: false`, excluded from query projections, and omitted by the explicit `toPublicRestaurant()` mapper. No raw Mongoose document is ever returned to clients.
2. **Allergen handling without silent drops:** Known aliases normalize to the 7 dataset allergens (`dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`). `"seafood"` maps to `shellfish` **and** blocks dish names containing `"fish"` because some fish dishes in the dataset have `allergens: []`. Unknown allergens are retained and checked against both `dish.allergens` and `dish.name`.
3. **Time-dependent functions take `now`:** Opening-hours checks (`Asia/Kolkata`, start included, end excluded, overnight ranges like `18:00-02:00`), confirmation expiry, order tracking timelines, and cancellation windows all accept `now: Date` for deterministic testing.
4. **ETA assumption (`20 km/h`):** `ETA = ceil(prepMinutes + (haversineKm / 20) * 60)`. Cart ETA uses the largest `prepMinutes` among items in the cart. `20 km/h` approximates urban courier speed with traffic.
5. **Transaction-backed order placement:** `placeOrder` runs inside a MongoDB multi-document transaction with bounded retry on transient `WriteConflict` errors. It verifies confirmation ownership, expiry, cart hash, restaurant hours, diet/allergen rules, and large-order acknowledgement (`> ₹2000`) *before* claiming the confirmation with an atomic `findOneAndUpdate`, ensuring parallel calls produce exactly one order and unacknowledged large orders leave the confirmation usable.
6. **Status without workers:** Order status is derived deterministically from `now - placedAt` (`<1m PLACED`, `<2m ACCEPTED`, `<5m PREPARING`, `<8m OUT_FOR_DELIVERY`, else `DELIVERED`). Cancellation uses a single atomic conditional update scoped to `userId` and `placedAt > now - 2 min`.
7. **Serverless-safe rate limiting:** Fixed-window buckets in MongoDB with a TTL index avoid broken in-memory rate limits on Vercel serverless functions.
