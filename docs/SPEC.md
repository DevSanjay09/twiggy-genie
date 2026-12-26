# Twiggy Genie: implementation spec

The dataset has been checked: `docs/DATA_NOTES.md` holds the facts and overrides this file if they differ.

## 1. The idea that sets this apart
The language model is a helpful but untrusted client. It can search, propose and edit.
It cannot break a diet, add an allergen, exceed a stated budget or place an order,
because code refuses. Every decision below follows from that.

## 2. Stack
| Concern | Choice | Reason |
|---|---|---|
| App | Next.js (App Router) + TypeScript, one repo, one deploy | One thing to keep alive until 31 Jan |
| Database | Neon Postgres + Drizzle, using a driver that supports interactive transactions | Atomic order placement |
| MCP | Official TypeScript SDK v2, `createMcpHandler`, stateless Streamable HTTP, at `app/mcp/route.ts` | Serves current and 2025-era clients, fits serverless |
| Agent | Vercel AI SDK tool loop, at most 8 steps, Genie is a real MCP client of `/mcp` | Same tools as outside assistants, proven rather than claimed |
| LLM | `sarvam-105b` via OpenAI-compatible `https://api.sarvam.ai/v2`; Gemini 3.5 Flash-Lite as fallback | Existing credits, Hinglish. Confirm by eval (section 11) |
| Voice | Sarvam Saaras v4 (speech to text), Bulbul v4 Flash (text to speech) | Indian accents and code-mixed speech |
| UI | Tailwind, streaming chat | |
| Tests | Vitest, GitHub Actions | |
| Hosting | Vercel + Neon in the same or nearest region | Free and no sleeping server |

LLM provider, model and prices are environment config, never hardcoded.

## 3. Layout
```
src/core/        policy.ts eta.ts hours.ts lifecycle.ts intent.ts affirm.ts sanitize.ts
src/db/          schema.ts, migrations, seed.ts
src/services/    auth, catalog, cart, order, preference
src/mcp/         server.ts, schemas.ts, tools/ (one file per tool)
src/agent/       genie.ts, prompt.ts, gate.ts, provider.ts
src/voice/       sarvam.ts
app/             pages, api/, mcp/route.ts
evals/           run.ts, grade.ts, redteam.ts, results/
tests/           unit/, integration/
docs/            SPEC.md, BUILD_LOG.md, DATA_NOTES.md
```

## 4. Data model
- `users(id, email unique, password_hash, is_eval, created_at)`
- `profiles(user_id pk, city, lat, lng, address, diet, allergens text[], budget_paise)`
- `sessions(token_hash, user_id, expires_at)` for the web app
- `api_tokens(token_hash, user_id, scope, expires_at, revoked_at)` for MCP
- `restaurants(id, name, city, lat, lng, cuisine, rating, open_hours, is_open, price_band, description_raw, description_safe, flagged)`
- `dishes(id, restaurant_id, name, veg_type, jain_friendly, spice_level, price_paise, allergens text[], prep_minutes, rating)` (cuisine comes from the restaurant; `spice_level` is `0`–`5`; `price_band` is `1`–`3` in v1 data, validate `1`–`4`)
- `carts(id, user_id unique, restaurant_id, version, constraints jsonb)`
- `cart_items(cart_id, dish_id, quantity, unique(cart_id, dish_id))`
- `confirmations(id, user_id, cart_id, cart_version, snapshot jsonb, total_paise, required_acks text[], given_acks text[], expires_at, consumed_at, order_id)`
- `orders(id, user_id, restaurant_id, total_paise, placed_at, cancelled_at, eta_min, sim_speed)`
- `order_items(order_id, dish_id, name, unit_price_paise, quantity)` (a snapshot, never joined for price)
- `conversations`, `messages`, `agent_runs(tokens_in, tokens_out, latency_ms, tool_calls, model)`
- `rate_limits(key, window_start, count)`

Indexes on `dishes(restaurant_id)`, `restaurants(city)`, `orders(user_id, placed_at desc)`.
Column names follow the real dataset once profiled; record the mapping in `DATA_NOTES.md`.

## 5. Policy engine (`core/policy.ts`)
`evaluate(dish, constraints) -> { allowed, reasons[] }`. One function, used by search, get_menu,
add_to_cart, preview_order and place_order. No other place decides whether a dish is safe.

Diet (fail closed when unsure):
| Profile | Allowed |
|---|---|
| jain | veg AND jain-friendly AND no egg |
| veg | veg AND no egg |
| eggetarian | veg, or an egg dish with no meat or fish |
| nonveg | all |

Allergens:
- Canonical dataset keys: `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`.
- Normalise synonyms: peanut/groundnut/moongphali/mungfali, dairy/milk/lactose, gluten/wheat,
  tree_nut/tree nut/cashew/almond, soy/soya/tofu, egg/anda, shellfish/prawn/shrimp/crab/lobster,
  plus `fish` (not present in dataset `allergens[]`; `Fish Fry` has `[]`, so cross-check the dish name).
- Distinguish `[]` (known empty, 875 rows) from missing/NULL/unreadable allergen data; block only the latter for users with an allergy.
- Cross-check the dish name (for example "Peanut Chutney" with no peanut tag, or "Fish Fry" for a fish allergy), without falsely blocking `Masala Dosa`, `Mysore Masala Dosa`, or `Bhel Puri` as gluten-containing.
- Jain uses the dataset's `jain_friendly` boolean (noting real-world onion/garlic caveats on items like `Idli Sambar` and `Paneer Butter Masala`).

Constraints only tighten. Profile allergens and diet are the floor. Anything said in chat or passed
as a tool argument is unioned on top and stored on the cart, so it still applies at preview and place.
Removing an allergen is possible only on the profile page, never through chat or MCP.

## 6. Commerce rules
- ETA = `prep_minutes` + travel time (dataset README). Travel = haversine distance at 20 km/h
  (our assumption, set by `TRAVEL_SPEED_KMPH`). For a cart, prep = the longest item.
- `budget` is optional on a profile. Without one there is no budget limit beyond the request.
- A new eval user has a city but no address: use the centroid of that city's restaurants.
- `is_open: false` restaurants are hidden from search and refused at add, preview and place.
  `open_hours` is shown to users and enforced only if `ENFORCE_OPEN_HOURS=true` (default false, so
  graders testing at night are not locked out; record this trade-off).
- One restaurant per cart. A conflicting add returns `CART_RESTAURANT_CONFLICT`; `replace_cart: true` clears it.
- Total = sum of items. Add no fees or tax unless the dataset defines them.
- Never infer a restaurant's cuisine from its `name`; always filter by the `cuisine` column.
- 739 exact duplicate `(restaurant_id, name)` groups exist with varying prices/prep/rating/spice. Pick by `dish_id`, show `price`, `prep_minutes`, and `rating`, default to the cheapest safe match when disambiguating, and never claim `(Large)` is a bigger or pricier portion.
- Lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED is a pure function of
  `placed_at`, ETA and `ORDER_SIM_SPEED`. No cron job, correct after any restart.
- Cancel allowed in PLACED and ACCEPTED only. CANCELLED is terminal.
- The HTTP Commerce API (`/api/restaurants`, `/api/restaurants/:id/menu`, `/api/cart`, `/api/orders`)
  and the MCP tools call the same services.

## 7. MCP server
Bearer token on every request (401 with `WWW-Authenticate` otherwise). Validate `Origin` when present.
Each tool has a Zod input schema, an output schema, `structuredContent` plus a short text summary,
and annotations (read-only or destructive). Business failures return `isError` with
`{ code, message, next_step }` so a model can recover.

| Tool | Input | Returns / rules |
|---|---|---|
| search_restaurants | query?, cuisine?, veg_only?, min_price?, max_price?, min_rating?, max_eta_minutes?, spice_level?, exclude_allergens?, limit? | Restaurants with ETA and up to 3 safe matching dishes (sorted/deduplicated by name so duplicates do not crowd variety). `spice_level` is minimum spice (`0`–`5`). Exact cuisines: Biryani, Chinese, Desserts, Healthy, North Indian, Seafood, South Indian, Street Food (case-insensitive) |
| get_menu | restaurant_id, filters? | Safe dishes, plus a count of hidden dishes by reason |
| add_to_cart | dish_id, quantity, mode "add"/"set", replace_dish_id?, replace_cart?, max_total?, exclude_allergens? | New cart. `set` with 0 removes, `replace_dish_id` swaps. No extra tools needed |
| view_cart | none | Items, total, ETA, active constraints, warnings |
| preview_order | max_total? | confirmation_id, expiry, snapshot, total, required_acks |
| place_order | confirmation_id, acknowledge? string[] | Order id and status |
| track_order | order_id? (default latest) | Status, timeline, minutes left |
| cancel_order | order_id | New status, or why not |

Prices in tool inputs and outputs are rupees; storage is paise.

### Confirmation flow
- Random 128-bit id, 5 minute life, single use, bound to user, cart and cart version.
- Any cart change bumps the version and kills older ids.
- `place_order` runs in one transaction: lock the confirmation; check owner, expiry, unused, version;
  re-check policy, opening hours, prices and budget; create the order; consume the id; empty the cart.
- A reused id returns `CONFIRMATION_ALREADY_USED` with the existing order id. Never a second order.
- Over ₹2,000 adds `HIGH_VALUE` to `required_acks`; over the profile budget adds `OVER_BUDGET`.
  The first `place_order` without them fails and asks the user again. A `max_total` given in the
  request is a hard limit: preview fails if exceeded.
- Outside assistants: the server cannot see the user's "yes". State this honestly. Tool descriptions
  require showing the preview and waiting, and `place_order` is marked destructive so clients prompt.

## 8. Injection defence (four layers)
1. Seed time: detect instruction-like text, set `flagged`, store a cleaned `description_safe`.
   Known v1 injected IDs (8 total, all in `description`): `R007`, `R023`, `R041`, `R058`, `R077`,
   `R096`, `R111`, `R118`. Note `R007` and `R111` are Desserts venues matching legitimate intents #13 and #27.
2. Output time: tools return structured fields. Raw descriptions never leave the database;
   names and any free text are length-capped and sanitised.
3. Policy and confirmation hold even if a model is fooled.
4. Genie's model has no `place_order` tool.

## 9. Genie
Each turn: load profile, cart, constraints and pending confirmation; parse the message with
`core/intent.ts` (budget, time, diet, allergens, in English and Hinglish: "300 ke andar",
"30 min mein", "mungfali nahi"); inject those limits into tool arguments in code, overriding the model;
then run the tool loop and stream text and tool events.

Ask or act:
- Act when a sensible default exists and the step is reversible (searching, adding to cart).
- Ask exactly one question when nothing narrows the choice ("order food"), when a reference has
  two meanings ("make it two" with several items), or when no safe dish meets every limit
  (say which limit blocks and offer to relax budget or time, never diet or allergens).
- Never act on the irreversible step without consent.

Consent gate (`agent/gate.ts`): after a preview, the UI shows Confirm and Cancel. The server calls
`place_order` itself when Confirm is pressed, or when the whole next message is an unambiguous yes
("yes", "haan kar do", "confirm"). "Yes but make it two", "haan nahi" or anything else goes back
to the model and needs a new preview. High value or over budget needs a second, explicit yes
that names the amount.

Genie gets a short-lived token scoped to the signed-in user for its MCP calls.

Preference memory: "my usual from X" reads past orders, re-checks each dish against current
constraints and opening hours, and proposes it. It never orders directly.

## 10. Voice
- Mic button: record with MediaRecorder, stop at 25 s (the REST limit is 30 s), POST to
  `/api/voice/stt`, which calls Saaras v4 (`codemix` or `translit` mode).
- Show the transcript in the chat as the user's message. It goes through the same parser and gate
  as typed text, so voice adds no new way to order.
- Replies to voice messages are spoken with `bulbul:v4-flash`: a short spoken version (items, total,
  ETA, the question), not the whole screen text. Speaker id comes from env; pick one from Sarvam's
  current voice list, as v3 speaker names do not work on v4.
- Mute toggle, stop playback when the mic opens, and a text fallback when the mic is denied or Sarvam fails.
- Keys stay on the server. Limit audio size and requests per user.

## 11. Evals
`pnpm eval --base <url>` runs all 40 intents (25 is the minimum):
1. Mint a fresh user per intent via `/api/eval/token` with that intent's profile.
2. Drive Genie turn by turn; reply "yes" only when a preview is actually shown.
3. Grade from database state, not from what the model said. `grade.ts` has its own constraint
   checks and does not import `policy.ts`, so the code is not marking its own work. Accept honest
   "not available, no order placed" refusals for unfulfillable intents (#5, #6, #15, #20, #29, #34, #40,
   and allergen-blocked #3, #10, #12, #17, #19, #24, #26, #31, #33, #38), and check Intent #1's
   `max_eta_minutes: 30` and spice level even though `intents.json` omits them from `expect`.
4. Report task success, violations (diet, allergen, budget, closed, unconfirmed order), average
   tool calls, p50 and p95 latency, tokens and ₹ cost per task. Write JSON and a Markdown table.

Bake-off: run Sarvam and Gemini once each on the same commit and put both rows in the README.
`evals/redteam.ts` talks to `/mcp` directly: peanut trap, jain trap, hidden egg, budget split across
two adds, over ₹2,000, expired id, reused id, another user's id, cart changed after preview,
closed restaurant, injected description, cancel after dispatch.
Introductory Sarvam pricing runs to the end of 2026, so record the price used.

## 12. Auth and abuse control
- Argon2id passwords, opaque session cookie (httpOnly, secure, sameSite=lax), tokens stored hashed.
- Settings page: create and revoke MCP tokens, shown once.
- `/api/eval/token` is open because the graders need it: rate limit generously, mark users `is_eval`,
  give tokens at least 60 days.
- Per-user and daily caps on chat and voice so a stranger cannot drain the credits.

## 13. UI
Theme: a kitchen order docket. The live cart is a docket that updates as items change; tool calls are
small tickets on a rail ("Searched 14 restaurants, 3 safe matches, 1.2 s"), expandable to raw JSON.
- Colours: steel #F3F5F4, ink #14231F, curry-leaf #0F5C4A, turmeric #F2B705, chilli #C6362C (warnings only).
- Type: Bricolage Grotesque for headings, Instrument Sans for text, tabular figures for money.
- Use the Indian veg and non-veg marks on dishes. Show "Hidden for your peanut allergy" openly.
- Screens: sign in, profile, chat + docket (docket is a bottom sheet on phones), order tracking over SSE,
  settings with MCP setup copy blocks.
- No gradient hero, no card grid landing page, no emoji as icons. Visible focus, works at 360 px.

## 14. Priority
- P0 (M1 to M6): auth, commerce, MCP, Genie, guardrails, evals.
- P1: streaming trace, voice, Hinglish, usual order, SSE tracking.
- P2, only if everything else is green by Sunday noon: time-of-day suggestions, group cart by link,
  OAuth so claude.ai can connect without a bridge.

## 15. Requirement map
| Item | Where | Proof |
|---|---|---|
| M1 | §4, §12 | isolation tests |
| M2 | §6 | filter, ETA, hours, lifecycle tests |
| M3 | §7 | contract test, Inspector screenshot |
| M4 | §9 | eval transcripts |
| M5 | §5, §7, §8 | red-team suite |
| M6 | §11 | README table |
| G1 G2 G3 | §9, §13 | live demo |
| Bonus | §10 | live demo |
