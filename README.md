# Twiggy Genie

Guarded food-ordering assistant over MCP (`/mcp`) and a kitchen-docket web chat (English & Hinglish), built on one shared set of 8 tools. The language model is treated as untrusted: diet, allergen, budget, opening-hours, and confirmation rules are enforced in code.

## Stack
- Next.js 15 (App Router, strict TypeScript) + Tailwind v4
- Neon Postgres + Drizzle ORM (`pg` interactive transactions)
- Official MCP TypeScript SDK v2 (`@modelcontextprotocol/server` v2.6.0 & `@modelcontextprotocol/client` v2.6.0), stateless Streamable HTTP at `/mcp`
- Vercel AI SDK v7 (`ai` v7.1.20) with `sarvam-105b` (OpenAI-compatible) and Gemini fallback
- Sarvam Saaras v4 (STT) & Bulbul v4 Flash (TTS) voice endpoints (server-side keys only)
- Vitest for unit and Neon integration tests

## Setup
1. Install dependencies: `pnpm install`
2. Copy `.env.example` to `.env.local` and fill in `DATABASE_URL` (Neon Postgres), `SARVAM_API_KEY`, and optionally `GEMINI_API_KEY` / `SARVAM_TTS_SPEAKER`.
3. Push schema and seed v1 dataset (`120` restaurants, `3,000` dishes):
   ```bash
   pnpm db:push
   pnpm db:seed
   ```
4. Run checks:
   ```bash
   pnpm typecheck && pnpm lint && pnpm test
   ```
5. Start the dev server: `pnpm dev`

## Live Neon DB integration tests
```bash
RUN_DB_TESTS=1 pnpm vitest run tests/integration/commerce-and-isolation.test.ts
```

## Getting an eval / MCP token
```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

## MCP client config
- **Cursor**:
  ```json
  {"mcpServers":{"twiggy":{"url":"https://APP/mcp","headers":{"Authorization":"Bearer TOKEN"}}}}
  ```
- **Claude Desktop** (via `mcp-remote`):
  ```json
  {"mcpServers":{"twiggy":{"command":"npx","args":["-y","mcp-remote","https://APP/mcp","--header","Authorization:${AUTH_HEADER}"],"env":{"AUTH_HEADER":"Bearer TOKEN"}}}}
  ```

## Scripts
- `pnpm eval -- --base http://localhost:3000` — runs the 40-intent eval harness (`evals/run.ts`) using the independent grader (`evals/grade.ts`).
- `pnpm redteam -- --base http://localhost:3000` — runs direct `/mcp` security checks (`evals/redteam.ts`).

## Evaluation results (M6)
Verified against live `http://localhost:3000` with Neon Postgres (`evals/results/eval-2026-12-25T19-58-58-413Z.json`):

| Model | Intents | Passed | Violations | Avg tools | p50 latency | p95 latency | Tokens (in / out) | Avg ₹/task |
|---|---|---|---|---|---|---|---|---|
| `sarvam-105b` | 25 | 25 (100%) | 0 | 2.2 | 7,077 ms | 18,755 ms | 200,796 / 31,388 | ₹0.0000* |

*\*`SARVAM_INPUT_INR_PER_1M` and `SARVAM_OUTPUT_INR_PER_1M` were set to `0` in `.env.local`; set your billed per-1M rates to compute non-zero ₹ cost.*

## Red-team security results (`/mcp`)
Verified live with `pnpm redteam -- --base http://localhost:3000`: **12/12 passed** (`unauth_401`, `exact_8_tools`, `injection_stripped_R007`, `closed_restaurant_refused`, `jain_trap_blocked`, `hidden_egg_blocked`, `budget_split_blocked`, `over_2000_requires_ack`, `foreign_confirmation_rejected`, `ack_order_succeeds`, `reused_confirmation_blocked`, `stale_confirmation_blocked`).

## Group orders (Bonus)
From the kitchen docket, click **Share group order link** to create a 2-hour shared URL (`/group/[code]`). Friends enter their name and add dishes from the restaurant's menu filtered by the host's diet and allergen floor. The host clicks **Merge into my cart** to import the items and go through normal preview + confirmation.

## Limitations
- Restaurant `description` fields in v1 contain 8 prompt injections (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`). They are flagged and sanitized at seed time; raw descriptions never leave Postgres.
- `open_hours` enforcement defaults to `ENFORCE_OPEN_HOURS=false` so off-hours testing is not blocked; `is_open: false` is always enforced.
- Outside MCP clients cannot prove a user said "yes" inside the client UI; tool descriptions require showing the preview and `place_order` is marked destructive.
- In v1 data, `Fish Fry` has no `fish` allergen tag (caught by name cross-check), `price_band` is `1–3`, `spice_level` is `0–5`, and there are no drinks.

## AI usage log
See [docs/BUILD_LOG.md](docs/BUILD_LOG.md) for phase-by-phase notes on what was built, what broke, what changed, and which parts AI wrote.
