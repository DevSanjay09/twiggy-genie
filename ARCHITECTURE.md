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

## Key Design Decisions & Trade-offs
1. **Untrusted LLM, enforced policy**: `src/core/policy.ts` is the single pure function checking diet, egg, Jain, and allergens (including name cross-checks for `Fish Fry` and untagged `Peanut Chutney`, without falsely blocking `Masala Dosa` or `Bhel Puri`).
2. **Row-locked single-use confirmations**: `placeOrder` locks the confirmation row with `SELECT ... FOR UPDATE`, re-validates ownership, expiry, unused state, cart version, opening hours, policy, prices, and required `HIGH_VALUE`/`OVER_BUDGET` acknowledgements. Concurrent calls serialize cleanly.
3. **Genie is a real MCP client**: `src/agent/genie.ts` creates a short-lived user-scoped token, connects to `/mcp` with `@modelcontextprotocol/client` v2.6.0, injects `core/intent.ts` hard limits into tool args, withholds `place_order`, and revokes the token in `finally`.
4. **Stateless MCP & derived order status**: No server memory or cron jobs are required on serverless. Order lifecycle (`PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED`) is a pure function of `placed_at`, `eta_minutes`, and `ORDER_SIM_SPEED`.
5. **Four-layer injection defence**: Seed-time flagging/sanitization (`description_raw` never leaves Postgres), structured length-capped outputs, policy/confirmation enforcement in code, and withholding `place_order` from Genie's LLM.
