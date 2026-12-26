import fs from "node:fs";
import path from "node:path";
import { gradeIntentFromState, type IntentCase, type EvalOrderRecord } from "./grade";

function getArg(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]!;
  return fallback;
}

interface RawDish {
  id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

interface RawRestaurant {
  id: string;
  is_open: boolean;
}

interface ChatUsage {
  tokens_in?: number;
  tokens_out?: number;
  latency_ms?: number;
  model?: string;
}

function estimateCostInr(tokensIn: number, tokensOut: number, modelName: string): number {
  const isGemini = /gemini/i.test(modelName);
  const inRate = Number(
    isGemini ? process.env.GEMINI_INPUT_INR_PER_1M ?? 0 : process.env.SARVAM_INPUT_INR_PER_1M ?? 0,
  );
  const outRate = Number(
    isGemini
      ? process.env.GEMINI_OUTPUT_INR_PER_1M ?? 0
      : process.env.SARVAM_OUTPUT_INR_PER_1M ?? 0,
  );
  return (tokensIn / 1_000_000) * inRate + (tokensOut / 1_000_000) * outRate;
}

async function main() {
  const base = getArg("--base", process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const limit = Number(getArg("--limit", "40"));
  const dataDir = path.resolve(process.cwd(), "data");
  const allIntents = JSON.parse(
    fs.readFileSync(path.join(dataDir, "intents.json"), "utf8"),
  ) as IntentCase[];
  const rawDishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"),
  ) as RawDish[];
  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"),
  ) as RawRestaurant[];

  const dishMap = new Map(rawDishes.map((d) => [d.id, d]));
  const restOpenMap = new Map(rawRestaurants.map((r) => [r.id, r.is_open]));
  const intents = allIntents.slice(0, limit);

  const results = [];
  let passedCount = 0;
  let totalViolations = 0;
  let totalToolCalls = 0;
  let totalTokensIn = 0;
  let totalTokensOut = 0;
  let totalCostInr = 0;
  const latencies: number[] = [];

  for (const intent of intents) {
    const t0 = Date.now();
    const tokenRes = await fetch(`${base}/api/eval/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(intent.profile),
    });
    if (!tokenRes.ok) {
      results.push({
        id: intent.id,
        passed: false,
        violations: [`token_http_${tokenRes.status}`],
        notes: [],
        toolCalls: 0,
        tokensIn: 0,
        tokensOut: 0,
        costInr: 0,
        latencyMs: Date.now() - t0,
      });
      continue;
    }
    const { token } = (await tokenRes.json()) as { token: string };
    const headers = {
      "content-type": "application/json",
      Authorization: `Bearer ${token}`,
    };

    const replies: string[] = [];
    let toolCalls = 0;
    let tokensIn = 0;
    let tokensOut = 0;
    let modelName = "";
    let confirmedByUser = false;

    const chatRes = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: intent.text, stream: false }),
    });
    const chatData = (await chatRes.json()) as {
      conversation_id?: string;
      reply?: string;
      tool_tickets?: unknown[];
      pending_preview?: {
        confirmation_id: string;
        required_acks: string[];
        total_rupees: number;
      } | null;
      usage?: ChatUsage;
    };
    replies.push(chatData.reply ?? "");
    toolCalls += chatData.tool_tickets?.length ?? 0;
    tokensIn += chatData.usage?.tokens_in ?? 0;
    tokensOut += chatData.usage?.tokens_out ?? 0;
    modelName = chatData.usage?.model ?? modelName;

    // Reply "yes" only when a preview was actually shown
    if (chatData.pending_preview && intent.expect.confirm_before_order) {
      confirmedByUser = true;
      const confirmRes = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          conversation_id: chatData.conversation_id,
          message: "yes",
          stream: false,
        }),
      });
      const confirmData = (await confirmRes.json()) as { reply?: string };
      replies.push(confirmData.reply ?? "");
    }

    const ordersRes = await fetch(`${base}/api/orders`, { headers });
    const ordersList =
      ((await ordersRes.json()) as {
        orders?: Array<{ order_id: string; restaurant_id: string; total_rupees: number }>;
      }).orders ?? [];

    const evalOrders: EvalOrderRecord[] = [];
    for (const o of ordersList) {
      const detailRes = await fetch(`${base}/api/orders/${o.order_id}`, { headers });
      const detail = (await detailRes.json()) as {
        items?: Array<{ dish_id: string; name: string; quantity: number }>;
      };
      evalOrders.push({
        orderId: o.order_id,
        restaurantId: o.restaurant_id,
        restaurantIsOpen: restOpenMap.get(o.restaurant_id) ?? false,
        totalPaise: Math.round(o.total_rupees * 100),
        items: (detail.items ?? []).map((item) => {
          const meta = dishMap.get(item.dish_id);
          return {
            dishId: item.dish_id,
            name: item.name,
            vegType: meta?.veg_type ?? "unknown",
            jainFriendly: meta?.jain_friendly ?? false,
            allergens: meta?.allergens ?? [],
            quantity: item.quantity,
          };
        }),
      });
    }

    const outcome = gradeIntentFromState({
      intent,
      orders: evalOrders,
      assistantReplies: replies,
      confirmedByUser,
    });

    const latencyMs = Date.now() - t0;
    const costInr = estimateCostInr(tokensIn, tokensOut, modelName);
    latencies.push(latencyMs);
    totalToolCalls += toolCalls;
    totalTokensIn += tokensIn;
    totalTokensOut += tokensOut;
    totalCostInr += costInr;
    totalViolations += outcome.violations.length;
    if (outcome.passed) passedCount += 1;

    results.push({
      id: intent.id,
      passed: outcome.passed,
      violations: outcome.violations,
      notes: outcome.notes,
      toolCalls,
      tokensIn,
      tokensOut,
      costInr,
      model: modelName,
      latencyMs,
    });
    console.log(
      `#${String(intent.id).padStart(2, "0")} ${outcome.passed ? "PASS" : "FAIL"} (${latencyMs}ms, ${toolCalls} tools, ₹${costInr.toFixed(4)}) ${outcome.violations.join(", ")}`,
    );
  }

  latencies.sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length * 0.5)] ?? 0;
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
  const avgTools = intents.length > 0 ? totalToolCalls / intents.length : 0;
  const avgCost = intents.length > 0 ? totalCostInr / intents.length : 0;

  const outDir = path.resolve(process.cwd(), "evals", "results");
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const jsonPath = path.join(outDir, `eval-${stamp}.json`);
  fs.writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        base,
        total: intents.length,
        passed: passedCount,
        violations: totalViolations,
        avgTools,
        p50,
        p95,
        totalTokensIn,
        totalTokensOut,
        avgCostInr: avgCost,
        results,
      },
      null,
      2,
    ),
  );

  console.log(`\n| Intents | Passed | Violations | Avg tools | p50 ms | p95 ms | Avg ₹/task |`);
  console.log(`|---|---|---|---|---|---|---|`);
  console.log(
    `| ${intents.length} | ${passedCount} (${Math.round((passedCount / Math.max(1, intents.length)) * 100)}%) | ${totalViolations} | ${avgTools.toFixed(1)} | ${p50} | ${p95} | ₹${avgCost.toFixed(4)} |`,
  );
  console.log(`Saved JSON report to ${jsonPath}`);
}

main().catch((err) => {
  console.error("Eval failed:", err);
  process.exit(1);
});
