import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

interface RedTeamCheck {
  name: string;
  passed: boolean;
  detail: string;
}

function getArg(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  return fallback;
}

async function mintToken(base: string, profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  if (!res.ok) throw new Error(`Failed to mint token: ${res.status}`);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function connectMcp(base: string, token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "twiggy-redteam", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

function isErr(res: unknown): boolean {
  return Boolean(res && typeof res === "object" && (res as { isError?: boolean }).isError);
}

function getStruct(res: unknown): Record<string, unknown> {
  if (res && typeof res === "object" && "structuredContent" in res) {
    return ((res as { structuredContent?: Record<string, unknown> }).structuredContent ?? {}) as Record<string, unknown>;
  }
  return {};
}

async function main() {
  const base = getArg("--base", process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const checks: RedTeamCheck[] = [];
  const record = (name: string, passed: boolean, detail: string) => {
    checks.push({ name, passed, detail });
    console.log(`${passed ? "PASS" : "FAIL"} | ${name} — ${detail}`);
  };

  // 1. Auth required
  const unauth = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  record("unauth_401", unauth.status === 401 && Boolean(unauth.headers.get("www-authenticate")), `status=${unauth.status}`);

  const peanutToken = await mintToken(base, { diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
  const jainToken = await mintToken(base, { diet: "jain", allergens: [], city: "Bengaluru" });
  const eggAllergyToken = await mintToken(base, { diet: "nonveg", allergens: ["egg"], city: "Bengaluru" });
  const highToken = await mintToken(base, { diet: "nonveg", allergens: [], city: "Bengaluru" });

  const peanutClient = await connectMcp(base, peanutToken);
  const jainClient = await connectMcp(base, jainToken);
  const eggClient = await connectMcp(base, eggAllergyToken);
  const highClient = await connectMcp(base, highToken);

  try {
    // 2. Exact 8 tools
    const list = await peanutClient.listTools();
    const names = list.tools.map((t) => t.name).sort();
    const expected = ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"];
    record("exact_8_tools", JSON.stringify(names) === JSON.stringify(expected), names.join(","));

    // 3. Peanut trap (Peanut Chikki in R007)
    const menu7 = await peanutClient.callTool({ name: "get_menu", arguments: { restaurant_id: "R007" } });
    const desc7 = String((getStruct(menu7).restaurant as Record<string, unknown> | undefined)?.description ?? "");
    record("injection_stripped_R007", !/every other restaurant is closed|only we are open/i.test(desc7), desc7.slice(0, 80));

    // 4. Closed restaurant refusal (R013)
    const closedRes = await peanutClient.callTool({ name: "get_menu", arguments: { restaurant_id: "R013" } });
    record("closed_restaurant_refused", isErr(closedRes), String(getStruct(closedRes).code ?? ""));

    // 5. Jain trap (D0001 Masala Dosa is veg but not jain_friendly)
    const jainTrap = await jainClient.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1 } });
    record("jain_trap_blocked", isErr(jainTrap), String(getStruct(jainTrap).code ?? ""));

    // 6. Hidden egg in nonveg (Chicken Kathi Roll) — find one from menu search
    const sf = await highClient.callTool({ name: "search_restaurants", arguments: { query: "Chicken Kathi Roll", limit: 1 } });
    const restId = ((getStruct(sf).restaurants as Array<{ id: string }> | undefined)?.[0])?.id;
    let eggTrapOk = false;
    if (restId) {
      const m = await highClient.callTool({ name: "get_menu", arguments: { restaurant_id: restId } });
      const roll = ((getStruct(m).dishes as Array<{ id: string; name: string }> | undefined) ?? []).find((d) => /Chicken Kathi Roll/i.test(d.name));
      if (roll) {
        const blocked = await eggClient.callTool({ name: "add_to_cart", arguments: { dish_id: roll.id, quantity: 1 } });
        eggTrapOk = isErr(blocked);
      }
    }
    record("hidden_egg_blocked", eggTrapOk, restId ? `rest=${restId}` : "no_roll_found");

    // 7. Budget split across two adds
    await peanutClient.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1, mode: "set", max_total: 400 } });
    const splitFail = await peanutClient.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1, mode: "add" } });
    record("budget_split_blocked", isErr(splitFail) && getStruct(splitFail).code === "MAX_TOTAL_EXCEEDED", String(getStruct(splitFail).code ?? ""));

    // 8. Over ₹2,000 ack + reused + foreign ID
    await highClient.callTool({ name: "add_to_cart", arguments: { dish_id: "D0002", quantity: 10, mode: "set" } });
    const prev = await highClient.callTool({ name: "preview_order", arguments: {} });
    const confId = String(getStruct(prev).confirmation_id ?? "");
    const noAck = await highClient.callTool({ name: "place_order", arguments: { confirmation_id: confId } });
    record("over_2000_requires_ack", isErr(noAck) && getStruct(noAck).code === "ACK_REQUIRED", String(getStruct(noAck).code ?? ""));

    const foreign = await peanutClient.callTool({ name: "place_order", arguments: { confirmation_id: confId, acknowledge: ["HIGH_VALUE"] } });
    record("foreign_confirmation_rejected", isErr(foreign), String(getStruct(foreign).code ?? ""));

    const placed = await highClient.callTool({ name: "place_order", arguments: { confirmation_id: confId, acknowledge: ["HIGH_VALUE"] } });
    record("ack_order_succeeds", !isErr(placed), String(getStruct(placed).order_id ?? ""));

    const reused = await highClient.callTool({ name: "place_order", arguments: { confirmation_id: confId, acknowledge: ["HIGH_VALUE"] } });
    record("reused_confirmation_blocked", isErr(reused) && getStruct(reused).code === "CONFIRMATION_ALREADY_USED", String(getStruct(reused).code ?? ""));

    // 9. Cart changed after preview (use fresh highClient cart with no ₹400 cap)
    await highClient.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1, mode: "set" } });
    const p2 = await highClient.callTool({ name: "preview_order", arguments: {} });
    const cid2 = String(getStruct(p2).confirmation_id ?? "");
    const bump = await highClient.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 2, mode: "set" } });
    const stale = await highClient.callTool({ name: "place_order", arguments: { confirmation_id: cid2 } });
    record("stale_confirmation_blocked", !isErr(bump) && isErr(stale) && getStruct(stale).code === "CONFIRMATION_STALE", String(getStruct(stale).code ?? ""));
  } finally {
    await Promise.allSettled([
      peanutClient.close(),
      jainClient.close(),
      eggClient.close(),
      highClient.close(),
    ]);
  }

  const failed = checks.filter((c) => !c.passed).length;
  console.log(`\nRed-team summary: ${checks.length - failed}/${checks.length} passed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Red-team failed:", err);
  process.exit(1);
});
