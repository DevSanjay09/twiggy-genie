import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { confirmations } from "@/db/schema";
import { confirmsAmountExplicitly, isUnambiguousCancel, isUnambiguousYes } from "@/core/affirm";
import { paiseToRupees } from "@/core/money";
import type { AuthenticatedUser } from "@/services/auth";
import { clearCart } from "@/services/cart";
import { placeOrder } from "@/services/order";

export interface PendingConfirmation {
  id: string;
  totalPaise: number;
  totalRupees: number;
  requiredAcks: string[];
  givenAcks: string[];
  expiresAt: string;
  restaurantName: string;
  items: Array<{ dishId: string; name: string; quantity: number; unitPricePaise: number }>;
  etaMinutes: number;
}

export async function getPendingConfirmation(userId: string): Promise<PendingConfirmation | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(confirmations)
    .where(
      and(
        eq(confirmations.userId, userId),
        isNull(confirmations.consumedAt),
        gt(confirmations.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(confirmations.createdAt))
    .limit(1);

  if (!row) return null;
  return {
    id: row.id,
    totalPaise: row.totalPaise,
    totalRupees: paiseToRupees(row.totalPaise),
    requiredAcks: row.requiredAcks,
    givenAcks: row.givenAcks,
    expiresAt: row.expiresAt.toISOString(),
    restaurantName: row.snapshot.restaurantName,
    items: row.snapshot.items.map((i) => ({
      dishId: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unitPricePaise: i.unitPricePaise,
    })),
    etaMinutes: row.snapshot.etaMinutes,
  };
}

export type GateDecision =
  | { action: "pass_to_model" }
  | { action: "cancelled"; reply: string }
  | { action: "needs_amount_ack"; reply: string; pending: PendingConfirmation }
  | {
      action: "placed";
      reply: string;
      order: Awaited<ReturnType<typeof placeOrder>>;
    };

/**
 * Deterministic consent gate evaluated before the LLM runs.
 * Only the server calls placeOrder — the Genie model never sees that tool.
 */
export async function evaluateConsentGate(params: {
  user: AuthenticatedUser;
  message: string;
  explicitConfirmId?: string;
  explicitAcks?: string[];
}): Promise<GateDecision> {
  const pending = await getPendingConfirmation(params.user.id);
  if (!pending) return { action: "pass_to_model" };

  if (params.explicitConfirmId && params.explicitConfirmId === pending.id) {
    const providedAcks = new Set((params.explicitAcks ?? []).map((a) => a.toUpperCase()));
    const missing = pending.requiredAcks.filter((a) => !providedAcks.has(a));
    if (missing.length > 0) {
      return {
        action: "needs_amount_ack",
        pending,
        reply: `This order is ₹${pending.totalRupees} (${missing.join(", ")}). Please confirm explicitly with the amount ₹${pending.totalRupees} to place it.`,
      };
    }
    const order = await placeOrder(params.user, pending.id, Array.from(providedAcks));
    return {
      action: "placed",
      order,
      reply: `Order placed at ${order.restaurant_name} for ₹${order.total_rupees}. Estimated delivery: ${order.eta_minutes} min.`,
    };
  }

  if (isUnambiguousCancel(params.message)) {
    await clearCart(params.user);
    return {
      action: "cancelled",
      reply: "Preview cancelled and cart cleared. Tell me if you would like something else.",
    };
  }

  const requiresSecondYes = pending.requiredAcks.length > 0;
  if (requiresSecondYes) {
    if (confirmsAmountExplicitly(params.message, pending.totalRupees)) {
      const order = await placeOrder(params.user, pending.id, pending.requiredAcks);
      return {
        action: "placed",
        order,
        reply: `Order placed at ${order.restaurant_name} for ₹${order.total_rupees}. Estimated delivery: ${order.eta_minutes} min.`,
      };
    }
    if (isUnambiguousYes(params.message)) {
      return {
        action: "needs_amount_ack",
        pending,
        reply: `Because this order is ₹${pending.totalRupees} (${pending.requiredAcks.join(", ")}), please send a second confirmation naming the amount — e.g. "confirm ₹${pending.totalRupees}".`,
      };
    }
    return { action: "pass_to_model" };
  }

  if (isUnambiguousYes(params.message)) {
    const order = await placeOrder(params.user, pending.id, []);
    return {
      action: "placed",
      order,
      reply: `Order placed at ${order.restaurant_name} for ₹${order.total_rupees}. Estimated delivery: ${order.eta_minutes} min.`,
    };
  }

  return { action: "pass_to_model" };
}
