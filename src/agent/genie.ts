import { generateText, stepCountIs, streamText, tool, type ToolSet } from "ai";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { parseUserIntent, type ParsedIntent } from "@/core/intent";
import { paiseToRupees } from "@/core/money";
import {
  addToCartInput,
  cancelOrderInput,
  getMenuInput,
  previewOrderInput,
  searchRestaurantsInput,
  trackOrderInput,
  viewCartInput,
} from "@/mcp/schemas";
import { getEnv } from "@/lib/env";
import {
  createApiToken,
  revokeApiToken,
  type AuthenticatedUser,
} from "@/services/auth";
import { viewCart } from "@/services/cart";
import { getUsualFromRestaurant } from "@/services/preference";
import { getPendingConfirmation } from "./gate";
import { buildGenieSystemPrompt } from "./prompt";
import { selectLanguageModel } from "./provider";

export interface ToolTicket {
  id: string;
  tool: string;
  summary: string;
  durationMs: number;
  raw: unknown;
}

export interface GenieTurnResult {
  reply: string;
  toolTickets: ToolTicket[];
  modelName: string;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
}

export interface StreamCallbacks {
  onToolTicket?: (ticket: ToolTicket) => void;
  onDelta?: (text: string) => void;
}

function mergeStringArrays(a: unknown, b: string[]): string[] | undefined {
  const out = new Set<string>();
  if (Array.isArray(a)) {
    for (const item of a) {
      if (typeof item === "string" && item.trim()) out.add(item.trim());
    }
  }
  for (const item of b) out.add(item);
  return out.size > 0 ? Array.from(out) : undefined;
}

function extractUsualQuery(message: string): { wantsUsual: boolean; restaurantQuery?: string } {
  const lower = message.toLowerCase();
  const wantsUsual = /\b(my\s+usual|the\s+usual|usual\s+order|same\s+as\s+last|repeat\s+(?:my\s+)?order|last\s+order|regular\s+order)\b/.test(
    lower,
  );
  if (!wantsUsual) return { wantsUsual: false };
  const fromMatch = /\bfrom\s+([a-z0-9\s'-]{2,40}?)(?:[?.!,]|$)/i.exec(message);
  return {
    wantsUsual: true,
    restaurantQuery: fromMatch?.[1]?.trim(),
  };
}

/**
 * Overrides model-supplied arguments with deterministic limits extracted by core/intent.ts.
 * Safety limits only tighten, never loosen.
 */
function enforceIntentOnArgs(
  toolName: string,
  rawArgs: Record<string, unknown>,
  intent: ParsedIntent,
): Record<string, unknown> {
  const args: Record<string, unknown> = { ...rawArgs };
  const intentBudgetRupees =
    intent.maxTotalPaise !== undefined ? paiseToRupees(intent.maxTotalPaise) : undefined;

  if (toolName === "search_restaurants") {
    if (intent.diet === "veg" || intent.diet === "jain") args.veg_only = true;
    const allergens = mergeStringArrays(args.exclude_allergens, intent.allergens);
    if (allergens) args.exclude_allergens = allergens;
    if (intentBudgetRupees !== undefined) {
      args.max_price =
        typeof args.max_price === "number"
          ? Math.min(args.max_price, intentBudgetRupees)
          : intentBudgetRupees;
    }
    if (intent.maxEtaMinutes !== undefined) {
      args.max_eta_minutes =
        typeof args.max_eta_minutes === "number"
          ? Math.min(args.max_eta_minutes, intent.maxEtaMinutes)
          : intent.maxEtaMinutes;
    }
    if (intent.minSpiceLevel !== undefined) {
      args.spice_level =
        typeof args.spice_level === "number"
          ? Math.max(args.spice_level, intent.minSpiceLevel)
          : intent.minSpiceLevel;
    }
    if (intent.maxSpiceLevel !== undefined) {
      args.max_spice_level =
        typeof args.max_spice_level === "number"
          ? Math.min(args.max_spice_level, intent.maxSpiceLevel)
          : intent.maxSpiceLevel;
    }
  } else if (toolName === "get_menu") {
    if (intent.diet === "veg" || intent.diet === "jain") args.veg_only = true;
    const allergens = mergeStringArrays(args.exclude_allergens, intent.allergens);
    if (allergens) args.exclude_allergens = allergens;
    if (intentBudgetRupees !== undefined) {
      args.max_price =
        typeof args.max_price === "number"
          ? Math.min(args.max_price, intentBudgetRupees)
          : intentBudgetRupees;
    }
  } else if (toolName === "add_to_cart" || toolName === "preview_order") {
    if (intentBudgetRupees !== undefined) {
      args.max_total =
        typeof args.max_total === "number"
          ? Math.min(args.max_total, intentBudgetRupees)
          : intentBudgetRupees;
    }
    if (toolName === "add_to_cart") {
      const allergens = mergeStringArrays(args.exclude_allergens, intent.allergens);
      if (allergens) args.exclude_allergens = allergens;
    }
  }

  return args;
}

function summarizeToolResult(toolName: string, result: unknown): string {
  if (result && typeof result === "object" && "content" in result) {
    const content = (result as { content?: Array<{ type?: string; text?: string }> }).content;
    const firstText = content?.find((c) => c.type === "text")?.text;
    if (firstText) return `${toolName}: ${firstText.slice(0, 90)}`;
  }
  return `Called ${toolName}`;
}

function buildMcpTools(callMcp: (name: string, rawArgs: Record<string, unknown>) => Promise<unknown>): ToolSet {
  // place_order is intentionally omitted: Genie's LLM can never call it.
  return {
    search_restaurants: tool({
      description: "Search safe open restaurants in the user's city with ETA and sample dishes.",
      inputSchema: searchRestaurantsInput,
      execute: async (args) => callMcp("search_restaurants", args),
    }),
    get_menu: tool({
      description: "Fetch safe dishes for a restaurant and counts of dishes hidden by policy.",
      inputSchema: getMenuInput,
      execute: async (args) => callMcp("get_menu", args),
    }),
    add_to_cart: tool({
      description: "Add, set (0 removes), or swap a dish in the cart.",
      inputSchema: addToCartInput,
      execute: async (args) => callMcp("add_to_cart", args),
    }),
    view_cart: tool({
      description: "Inspect the current cart, total, ETA, active constraints, and warnings.",
      inputSchema: viewCartInput,
      execute: async () => callMcp("view_cart", {}),
    }),
    preview_order: tool({
      description: "Create a single-use preview confirmation for the user to approve.",
      inputSchema: previewOrderInput,
      execute: async (args) => callMcp("preview_order", args),
    }),
    track_order: tool({
      description: "Track the latest order or a specific order ID.",
      inputSchema: trackOrderInput,
      execute: async (args) => callMcp("track_order", args),
    }),
    cancel_order: tool({
      description: "Cancel an order that is still PLACED or ACCEPTED.",
      inputSchema: cancelOrderInput,
      execute: async (args) => callMcp("cancel_order", args),
    }),
  };
}

async function executeGenieTurn(params: {
  user: AuthenticatedUser;
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  streaming: boolean;
  replyLanguage?: string;
  callbacks?: StreamCallbacks;
}): Promise<GenieTurnResult> {
  const startMs = Date.now();
  const selected = selectLanguageModel();
  if (!selected) {
    const reply =
      "No LLM API key is configured yet. Add SARVAM_API_KEY or GEMINI_API_KEY to .env.local to enable Genie chat. You can still use /mcp and the HTTP Commerce API directly.";
    params.callbacks?.onDelta?.(reply);
    return {
      reply,
      toolTickets: [],
      modelName: "unconfigured",
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: Date.now() - startMs,
    };
  }

  const parsedIntent = parseUserIntent(params.message);
  const usualIntent = extractUsualQuery(params.message);
  const [cart, pending, usualOrder] = await Promise.all([
    viewCart(params.user),
    getPendingConfirmation(params.user.id),
    usualIntent.wantsUsual
      ? getUsualFromRestaurant(params.user, usualIntent.restaurantQuery)
      : Promise.resolve(null),
  ]);

  const systemPrompt = buildGenieSystemPrompt({
    user: params.user,
    cart,
    parsedIntent,
    hasPendingPreview: pending !== null,
    pendingTotalRupees: pending?.totalRupees,
    pendingRequiredAcks: pending?.requiredAcks,
    usualOrder,
    replyLanguage: params.replyLanguage,
  });

  // Short-lived user-scoped token so Genie is a genuine MCP client of /mcp.
  const tempToken = await createApiToken({
    userId: params.user.id,
    label: "genie-ephemeral",
    scope: "mcp",
    ttlDays: 1,
  });

  const mcpUrl = new URL("/mcp", getEnv().APP_URL);
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: {
      headers: {
        Authorization: `Bearer ${tempToken.token}`,
      },
    },
  });
  const client = new Client({ name: "twiggy-genie-agent", version: "1.0.0" });
  const toolTickets: ToolTicket[] = [];

  try {
    await client.connect(transport);

    const callMcp = async (name: string, rawArgs: Record<string, unknown>) => {
      const t0 = Date.now();
      const enforcedArgs = enforceIntentOnArgs(name, rawArgs, parsedIntent);
      const res = await client.callTool({ name, arguments: enforcedArgs });
      const durationMs = Date.now() - t0;
      const ticket: ToolTicket = {
        id: crypto.randomUUID(),
        tool: name,
        summary: summarizeToolResult(name, res),
        durationMs,
        raw: res,
      };
      toolTickets.push(ticket);
      params.callbacks?.onToolTicket?.(ticket);
      return res;
    };

    const tools = buildMcpTools(callMcp);
    const messages = [
      ...params.history.slice(-12),
      { role: "user" as const, content: params.message },
    ];

    if (params.streaming) {
      const stream = streamText({
        model: selected.model,
        system: systemPrompt,
        messages,
        tools,
        stopWhen: stepCountIs(8),
      });

      let fullText = "";
      for await (const chunk of stream.textStream) {
        if (chunk.length > 0) {
          fullText += chunk;
          params.callbacks?.onDelta?.(chunk);
        }
      }

      const usage = await stream.usage;
      return {
        reply: fullText || "Done.",
        toolTickets,
        modelName: selected.name,
        tokensIn: usage?.inputTokens ?? 0,
        tokensOut: usage?.outputTokens ?? 0,
        latencyMs: Date.now() - startMs,
      };
    }

    const result = await generateText({
      model: selected.model,
      system: systemPrompt,
      messages,
      tools,
      stopWhen: stepCountIs(8),
    });

    return {
      reply: result.text || "Done.",
      toolTickets,
      modelName: selected.name,
      tokensIn: result.usage?.inputTokens ?? 0,
      tokensOut: result.usage?.outputTokens ?? 0,
      latencyMs: Date.now() - startMs,
    };
  } finally {
    await client.close().catch(() => {});
    await revokeApiToken(params.user.id, tempToken.tokenHash).catch(() => {});
  }
}

export async function runGenieTurn(params: {
  user: AuthenticatedUser;
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  replyLanguage?: string;
}): Promise<GenieTurnResult> {
  return executeGenieTurn({ ...params, streaming: false });
}

export async function streamGenieTurn(params: {
  user: AuthenticatedUser;
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  replyLanguage?: string;
  callbacks: StreamCallbacks;
}): Promise<GenieTurnResult> {
  return executeGenieTurn({ ...params, streaming: true });
}
