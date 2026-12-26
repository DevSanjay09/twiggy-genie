# Your checklist (deadline Sun 27 Dec, 11:59 PM IST)

## Get these first
Public GitHub repo (new, created now), Neon database, Vercel account, Sarvam API key,
Gemini API key (fallback). Put keys only in `.env.local` and Vercel settings.

## Schedule
| When | Target |
|---|---|
| Fri 25 | Prompts 0 to 2, deployed |
| Sat 26 morning | Prompt 3, Inspector working on the live URL |
| Sat 26 afternoon and night | Prompt 4, first eval run |
| Sun 27 morning | Prompts 5 and 6 |
| Sun 27 to 6 PM | Prompt 7, your own reading |
| Sun 27 by 8 PM | Submit. Links lock, so leave margin |

If late, cut P2, then "usual", then SSE polish. Never cut guardrails, evals or docs.

## Connect a client (replace APP and TOKEN)
Get a token:
    curl -X POST https://APP/api/eval/token -H "content-type: application/json" \
      -d '{"diet":"veg","allergens":["peanut"],"city":"<a city from the data>","budget":500}'

Cursor:
    {"mcpServers":{"twiggy":{"url":"https://APP/mcp","headers":{"Authorization":"Bearer TOKEN"}}}}

Claude Desktop (bridge, because the server uses a bearer token rather than OAuth):
    {"mcpServers":{"twiggy":{"command":"npx",
      "args":["-y","mcp-remote","https://APP/mcp","--header","Authorization:${AUTH_HEADER}"],
      "env":{"AUTH_HEADER":"Bearer TOKEN"}}}}

## "What you built" (under 600 characters; edit to match what really works)
Twiggy Genie: food ordering over MCP and in our own voice-enabled chat (English and Hinglish), on one
set of 8 tools. The model is treated as untrusted: diet, allergen and budget rules run in code, and
orders need a single-use confirmation bound to the exact cart. Evals on <N> intents: <X>% success,
<V> violations, ₹<C> per task.

## Before you press submit
- [ ] Repo public; `git log -p` shows no keys
- [ ] Live link works in an incognito window and on a phone
- [ ] Eval token curl works on the live URL
- [ ] 8 tool names exact; Inspector connects
- [ ] README has test logins, feature status, AI usage log; ARCHITECTURE.md has diagram and trade-offs
- [ ] Demo video of 90 seconds linked in the README (optional but helps)
- [ ] Sarvam credit enough to last until 31 Jan; check weekly

## Interview: be able to explain these without notes
You tick a box saying you understand every line, and the AI usage log is required. So say plainly that
you built it with Antigravity, and read the code. Start with policy.ts, the place_order transaction,
gate.ts, the MCP route, then genie.ts.

1. Why is the confirmation id in code? A prompt is a request the model can ignore or be tricked out of.
   A database check cannot be argued with. It also stops replays, stale carts and double orders.
2. What if Claude Desktop calls preview and place back to back? The honest limit: the server cannot see
   the user's words. Client approval prompts help; OAuth plus an approval page would close it.
3. Ask or act? Act if reversible with a sensible default; ask one question if ambiguous or blocked.
4. Why not let the model filter allergens? It is probabilistic, and descriptions are hostile.
5. Why stateless MCP and a derived order status? No server memory to lose on serverless.
6. Two place_order calls at once? Walk through the row lock and single-use consume.
7. One eval failure and what you changed: take a real one from BUILD_LOG.md. Show the transcript,
   root cause, fix, and numbers before and after.
