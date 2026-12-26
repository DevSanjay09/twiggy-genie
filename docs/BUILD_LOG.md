# Build Log

## Phase 0: Data profiling & verification
- Extracted `twiggy-genie-kit.zip` and verified SHA-256 parity with root docs; moved dataset copy to `data/`.
- Profiled all 120 restaurants, 3,000 dishes (JSON vs CSV: 0 diffs), and 40 intents in `docs/DATA_NOTES.md`.
- Caught mismatches: `price_band` is `1-3` (not `1-4`), `spice_level` is `0-5` (not `1-5`), 13 distinct intent sentences (not 12), 8 injected descriptions (`R007` and `R111` intersect dessert intents #13/#27), `Fish Fry` has no `fish` allergen tag, and 0 drinks exist.
- Updated `docs/SPEC.md` §4-§8 and §11 to match verified dataset facts.
- Analysis scripts and `docs/DATA_NOTES.md` were written by AI.

## Phase 1: Skeleton, DB schema, seed, auth
- Built Next.js 15 + strict TypeScript + Tailwind v4 + Vitest + GitHub Actions CI + `.env.example`.
- Added Drizzle Postgres schema (`src/db/schema.ts`) using `pg` interactive transactions, matching dataset columns (`cuisine`, `price_band`, `prep_minutes`, `spice_level` 0-5, `description_raw`/`description_safe`/`flagged`), plus idempotent seed (`src/db/seed.ts`).
- Built Argon2id auth, hashed opaque sessions and MCP tokens, profile API, token API, and `POST /api/eval/token` (rate-limited, `is_eval=true`, 90-day TTL, city centroid fallback).
- ESLint flat config needed direct resolution of `eslint-config-next` transitive plugins under pnpm strict isolation. All code written by AI; live Neon migration/seed and Vercel deploy await `.env.local` `DATABASE_URL`.

## Phase 2: Pure core rules & HTTP Commerce API
- Implemented pure `src/core/` modules: `types.ts`, `allergens.ts`, `policy.ts`, `eta.ts`, `hours.ts`, `lifecycle.ts`, `sanitize.ts`, `affirm.ts`, `intent.ts`, `money.ts`.
- Verified diet/allergen matrix (including `Chicken Kathi Roll` egg-in-nonveg, `Fish Fry` name cross-check, no false-positive gluten on `Masala Dosa`/`Bhel Puri`), `18:00-02:00` IST midnight crossing, order lifecycle, all 8 injected restaurants in `data/restaurants.json`, English/Hinglish intent parser, and affirmation gate.
- Built services (`catalog.ts`, `cart.ts`, `order.ts`, `preference.ts`) and HTTP Commerce API (`/api/restaurants`, `/api/restaurants/[id]/menu`, `/api/cart`, `/api/orders`, `/api/orders/[id]`, `/api/orders/[id]/cancel`). Written by AI.

## Phase 3: MCP server (`/mcp`)
- Checked installed `@modelcontextprotocol/server` v2.6.0 types; discovered it requires `zod` `^4.2.0` (`zod` upgraded from `3.25.76` to `4.6.7`, matching `ai` v7.1.20 peer dep).
- Implemented `src/mcp/server.ts` with exact 8 tool names and `src/app/mcp/route.ts` via `createMcpHandler` (stateless Streamable HTTP, Bearer auth with 401 `WWW-Authenticate`, `Origin` validation).
- Added unit contract test `tests/unit/mcp-contract.test.ts`; live concurrent `place_order` / Inspector tests await Neon `DATABASE_URL`. Written by AI.

## Phase 4: Genie agent, consent gate & kitchen-docket UI
- Implemented `src/agent/provider.ts` (Sarvam OpenAI-compatible + Gemini fallback via env), `src/agent/prompt.ts`, `src/agent/gate.ts` (deterministic Confirm/Cancel + second amount-named confirmation for `HIGH_VALUE`/`OVER_BUDGET`), and `src/agent/genie.ts` (real MCP client of `/mcp` using `@modelcontextprotocol/client` v2.6.0 with short-lived token, `place_order` withheld, `core/intent.ts` hard limits enforced in code).
- Implemented `/api/chat` and kitchen-docket UI (`/`, `/login`, `/profile`, `/settings`, `/orders`) with Indian veg/non-veg/egg marks, expandable tool-call tickets, and mobile bottom-sheet docket.
- `pnpm typecheck && pnpm lint && pnpm test` pass locally. Live LLM chat checks await `SARVAM_API_KEY` or `GEMINI_API_KEY`. Written by AI.

## Phase 5: Neon DB live verification, evals & red-team suite
- Updated `drizzle.config.ts` and `src/db/seed.ts` to load `.env.local`; pushed schema to Neon Postgres and ran `pnpm db:seed` twice cleanly (`120 restaurants (9 closed, 8 flagged, 12 late-night) and 3000 dishes`).
- Added live Neon integration suite `tests/integration/commerce-and-isolation.test.ts`; all 5 tests passed (user isolation, concurrent `placeOrder` race, stale/expired confirmation IDs, `HIGH_VALUE` ack + cancel-after-dispatch, closed `R013` + sanitized `R007`).
- Built independent grader `evals/grade.ts` (no `policy.ts` import), red-team suite `evals/redteam.ts`, and 40-intent runner `evals/run.ts`. Written by AI.

## Phase 6: SSE tracking, voice & preference memory
- Added SSE order tracking (`src/app/api/orders/[id]/stream/route.ts`, closes on `DELIVERED`/`CANCELLED`), "my usual" endpoint (`src/app/api/orders/usual/route.ts`), and Sarvam Saaras v4 / Bulbul v4 Flash voice helpers (`src/voice/sarvam.ts`) with rate-limited `/api/voice/stt` and `/api/voice/tts`.
- Drafted `README.md` and `ARCHITECTURE.md` (with Mermaid diagram). Written by AI; `SARVAM_TTS_SPEAKER` is still empty in `.env.local`.

## Phase 6b: Complete M3/M6/G1/G2/G3 gaps (except git/vercel)
- Added Zod `outputSchema` definitions to all 8 MCP tools in `src/mcp/schemas.ts` & `src/mcp/server.ts`, and made `POST /api/eval/token` accept `budget: null`.
- Implemented true token-by-token streaming in `src/agent/genie.ts` (`streamGenieTurn` via AI SDK v7 `streamText`) and SSE streaming in `POST /api/chat` (preserving JSON mode for `evals/run.ts`), plus live `tool_ticket` & `delta` rendering in `src/app/page.tsx`.
- Wired preference memory (`getUsualFromRestaurant`) into Genie's context when users ask for their usual order (G2).
- Wired `EventSource` live order tracking into the chat stream after order placement (G3), closing automatically on `DELIVERED`/`CANCELLED`.
- Fixed `evals/run.ts` to fetch `/api/orders/[id]` items and join `data/dishes.json` + `data/restaurants.json` for independent grading, plus report tokens and ₹ cost per task from `POST /api/chat` `usage`. Written by AI.

## Phase 7: Group orders, red-team fix & live M6 eval
- Added group orders via shared link (`/group/[code]`): `group_orders` and `group_order_items` tables pushed to Neon, service (`src/services/group-order.ts`) enforcing the host's diet/allergen floor, API routes (`/api/group-orders`, `/api/group-orders/[code]`), and docket **Share group order link** button.
- Ran live `/mcp` red-team suite: first run hit 11/12 because `peanutClient` kept its ₹400 cap from the split-budget test; moved stale-confirmation test to `highClient`'s uncapped cart and verified **12/12 passed**.
- Ran live M6 eval (`sarvam-105b`, 25 intents): **25/25 (100%) passed**, `0` violations, `2.2` avg tools, p50 `7,077 ms`, p95 `18,755 ms`, `200,796` input / `31,388` output tokens (`₹0.0000` with env rates set to `0`). Recorded real table in `README.md`. Written by AI.
