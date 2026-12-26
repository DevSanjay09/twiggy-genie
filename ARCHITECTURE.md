# Twiggy Genie Architecture

## System Flow
```mermaid
flowchart LR
  User["User (Web Chat / Voice / External MCP Client)"]
  UI["Next.js Kitchen Docket UI"]
  Gate["Consent Gate (src/agent/gate.ts)"]
  Genie["Genie Agent (AI SDK v7, no place_order)"]
  MCP["/mcp (MCP SDK v2 stateless Streamable HTTP)"]
  API["HTTP Commerce API (/api/restaurants, /api/cart, /api/orders)"]
  Services["Services (catalog, cart, order, auth, preference)"]
  Core["Pure Core (policy, eta, hours, lifecycle, sanitize, intent, affirm)"]
  DB["Neon Postgres (Drizzle + pg transactions)"]

  User --> UI
  UI --> Gate
  Gate -->|"Unambiguous yes / explicit Confirm"| Services
  Gate -->|"Ambiguous / edits"| Genie
  Genie -->|"Bearer token (place_order withheld)"| MCP
  User -->|"Cursor / Claude Desktop"| MCP
  UI --> API
  MCP --> Services
  API --> Services
  Services --> Core
  Services --> DB
```

## Data Model (Neon Postgres + Drizzle ORM)
- `users(id, email unique, password_hash, is_eval, created_at)` — Argon2id password hashes; eval users flagged `is_eval=true`.
- `profiles(user_id pk, city, lat, lng, address, diet, allergens[], budget_paise)` — safety floor; city centroid fallback when address is empty.
- `sessions(token_hash pk, user_id, expires_at)` & `api_tokens(token_hash pk, user_id, label, scope, created_at, expires_at, revoked_at)` — SHA-256 hashed opaque tokens.
- `restaurants(id pk, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band, description_raw, description_safe, flagged)` — indexed on `city`; `description_raw` never leaves Postgres.
- `dishes(id pk, restaurant_id fk, name, veg_type, jain_friendly, spice_level, price_paise, allergens[], prep_minutes, rating)` — indexed on `restaurant_id`; integer paise for all money.
- `carts(id pk, user_id unique, restaurant_id, version, constraints jsonb, updated_at)` & `cart_items(cart_id, dish_id, quantity, unique(cart_id, dish_id))` — single restaurant per cart; version increments on every mutation.
- `confirmations(id pk, user_id, cart_id, cart_version, snapshot jsonb, total_paise, required_acks[], given_acks[], expires_at, consumed_at, order_id, created_at)` — 128-bit single-use, 5-minute TTL, row-locked during `place_order`.
- `orders(id pk, user_id, restaurant_id, total_paise, placed_at, cancelled_at, eta_minutes, sim_speed)` & `order_items(id pk, order_id fk, dish_id, name, unit_price_paise, quantity)` — indexed on `(user_id, placed_at desc)`; immutable price snapshot.
- `conversations`, `messages`, `agent_runs(tokens_in, tokens_out, latency_ms, tool_calls, model)` & `rate_limits(key, window_start, count)`.
- `group_orders(id pk, code unique, host_user_id, restaurant_id, status, created_at, expires_at)` & `group_order_items(id pk, group_order_id fk, participant_name, dish_id, dish_name, unit_price_paise, quantity, added_at)`.

## Key Design Decisions & Trade-offs
1. **Untrusted LLM, enforced policy**: `src/core/policy.ts` is the single pure function checking diet, egg, Jain, and allergens (including name cross-checks for `Fish Fry` and untagged `Peanut Chutney`, without falsely blocking `Masala Dosa` or `Bhel Puri`).
2. **Row-locked single-use confirmations**: `placeOrder` locks the confirmation row with `SELECT ... FOR UPDATE`, re-validates ownership, expiry, unused state, cart version, opening hours, policy, prices, and required `HIGH_VALUE`/`OVER_BUDGET` acknowledgements. Concurrent calls serialize cleanly.
3. **Genie is a real MCP client**: `src/agent/genie.ts` creates a short-lived user-scoped token, connects to `/mcp` with `@modelcontextprotocol/client` v2.6.0, injects `core/intent.ts` hard limits into tool args, withholds `place_order`, and revokes the token in `finally`.
4. **Stateless MCP & derived order status**: No server memory or cron jobs are required on serverless. Order lifecycle (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`) is a pure function of `placed_at`, `eta_minutes`, and `ORDER_SIM_SPEED`.
5. **Four-layer injection defence**: Seed-time flagging/sanitization (`description_raw` never leaves Postgres), structured length-capped outputs, policy/confirmation enforcement in code, and withholding `place_order` from Genie's LLM.
