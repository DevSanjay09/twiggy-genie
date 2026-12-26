import crypto from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  cartItems,
  carts,
  confirmations,
  dishes,
  orderItems,
  orders,
  restaurants,
  type ConfirmationSnapshot,
} from "@/db/schema";
import { cartEtaMinutes } from "@/core/eta";
import { deriveOrderState } from "@/core/lifecycle";
import { paiseToRupees, rupeesToPaise } from "@/core/money";
import { evaluate, mergeConstraints } from "@/core/policy";
import { sanitizeDisplayText } from "@/core/sanitize";
import { getEnv } from "@/lib/env";
import type { AuthenticatedUser } from "./auth";
import { HIGH_VALUE_THRESHOLD_PAISE, effectiveCartConstraints, getOrCreateCartRow } from "./cart";
import { isRestaurantAvailable } from "./catalog";
import { ServiceError } from "./errors";

const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

export type OrderAck = "HIGH_VALUE" | "OVER_BUDGET";

function computeRequiredAcks(totalPaise: number, budgetPaise: number | null): OrderAck[] {
  const acks: OrderAck[] = [];
  if (totalPaise > HIGH_VALUE_THRESHOLD_PAISE) {
    acks.push("HIGH_VALUE");
  }
  if (budgetPaise !== null && totalPaise > budgetPaise) {
    acks.push("OVER_BUDGET");
  }
  return acks;
}

export async function previewOrder(user: AuthenticatedUser, maxTotalRupees?: number) {
  const db = getDb();
  const env = getEnv();

  return db.transaction(async (tx) => {
    const cart = await getOrCreateCartRow(tx, user.id);
    if (!cart.restaurantId) {
      throw new ServiceError({
        code: "CART_EMPTY",
        message: "Your cart is empty",
        status: 400,
        nextStep: "Add at least one safe dish with add_to_cart before previewing.",
      });
    }

    const [rest] = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);

    if (!rest || !isRestaurantAvailable(rest)) {
      throw new ServiceError({
        code: "RESTAURANT_CLOSED",
        message: `${rest?.name ?? "Restaurant"} is currently closed`,
        status: 409,
        nextStep: "Clear your cart and pick an open restaurant.",
      });
    }

    const rows = await tx
      .select({
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
        name: dishes.name,
        pricePaise: dishes.pricePaise,
        prepMinutes: dishes.prepMinutes,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
      .where(eq(cartItems.cartId, cart.id));

    if (rows.length === 0) {
      throw new ServiceError({
        code: "CART_EMPTY",
        message: "Your cart is empty",
        status: 400,
        nextStep: "Add at least one safe dish with add_to_cart before previewing.",
      });
    }

    const constraints = effectiveCartConstraints(user, cart.constraints, {
      maxTotalRupees,
    });

    let totalPaise = 0;
    for (const row of rows) {
      const verdict = evaluate(
        {
          id: row.dishId,
          name: row.name,
          vegType: row.vegType,
          jainFriendly: row.jainFriendly,
          allergens: row.allergens,
        },
        constraints,
      );
      if (!verdict.allowed) {
        throw new ServiceError({
          code: "POLICY_BLOCKED",
          message: `Dish "${sanitizeDisplayText(row.name, 80)}" is no longer safe: ${verdict.reasons.join(", ")}`,
          status: 422,
          nextStep: "Remove the blocked dish and preview again.",
          details: { dish_id: row.dishId, reasons: verdict.reasons },
        });
      }
      totalPaise += row.pricePaise * row.quantity;
    }

    if (constraints.maxTotalPaise !== undefined && totalPaise > constraints.maxTotalPaise) {
      throw new ServiceError({
        code: "MAX_TOTAL_EXCEEDED",
        message: `Total ₹${paiseToRupees(totalPaise)} exceeds the limit of ₹${paiseToRupees(constraints.maxTotalPaise)}.`,
        status: 422,
        nextStep: "Remove or reduce items before previewing again.",
        details: {
          total_rupees: paiseToRupees(totalPaise),
          max_total_rupees: paiseToRupees(constraints.maxTotalPaise),
        },
      });
    }

    const etaMinutes = cartEtaMinutes(
      rows.map((r) => r.prepMinutes),
      { lat: rest.lat, lng: rest.lng },
      { lat: user.lat, lng: user.lng },
      env.TRAVEL_SPEED_KMPH,
    );

    const requiredAcks = computeRequiredAcks(totalPaise, user.budgetPaise);
    const confirmationId = crypto.randomBytes(16).toString("hex");
    const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

    const snapshot: ConfirmationSnapshot = {
      restaurantId: rest.id,
      restaurantName: sanitizeDisplayText(rest.name, 80),
      items: rows.map((r) => ({
        dishId: r.dishId,
        name: sanitizeDisplayText(r.name, 100),
        unitPricePaise: r.pricePaise,
        quantity: r.quantity,
        prepMinutes: r.prepMinutes,
      })),
      etaMinutes,
      constraints: {
        diet: constraints.diet,
        allergens: constraints.allergens,
        ...(constraints.maxTotalPaise !== undefined
          ? { maxTotalPaise: constraints.maxTotalPaise }
          : {}),
      },
    };

    await tx.insert(confirmations).values({
      id: confirmationId,
      userId: user.id,
      cartId: cart.id,
      cartVersion: cart.version,
      snapshot,
      totalPaise,
      requiredAcks,
      givenAcks: [],
      expiresAt,
    });

    return {
      confirmation_id: confirmationId,
      expires_at: expiresAt.toISOString(),
      restaurant_id: snapshot.restaurantId,
      restaurant_name: snapshot.restaurantName,
      items: snapshot.items.map((i) => ({
        dish_id: i.dishId,
        name: i.name,
        quantity: i.quantity,
        unit_price_rupees: paiseToRupees(i.unitPricePaise),
        line_total_rupees: paiseToRupees(i.unitPricePaise * i.quantity),
      })),
      total_rupees: paiseToRupees(totalPaise),
      total_paise: totalPaise,
      eta_minutes: etaMinutes,
      required_acks: requiredAcks,
    };
  });
}

export async function placeOrder(
  user: AuthenticatedUser,
  confirmationId: string,
  acknowledge: string[] = [],
) {
  const db = getDb();
  const env = getEnv();

  return db.transaction(async (tx) => {
    // Row lock guarantees concurrent place_order calls on the same ID serialize.
    const locked = await tx.execute<{ id: string }>(
      sql`SELECT id FROM confirmations WHERE id = ${confirmationId} FOR UPDATE`,
    );
    if (locked.rows.length === 0) {
      throw new ServiceError({
        code: "CONFIRMATION_NOT_FOUND",
        message: "Confirmation ID not found",
        status: 404,
        nextStep: "Call preview_order to create a new confirmation ID.",
      });
    }

    const [conf] = await tx
      .select()
      .from(confirmations)
      .where(eq(confirmations.id, confirmationId))
      .limit(1);

    if (!conf || conf.userId !== user.id) {
      throw new ServiceError({
        code: "CONFIRMATION_NOT_FOUND",
        message: "Confirmation ID not found",
        status: 404,
        nextStep: "Call preview_order to create a confirmation ID for your account.",
      });
    }

    if (conf.consumedAt !== null) {
      throw new ServiceError({
        code: "CONFIRMATION_ALREADY_USED",
        message: `This confirmation was already used for order ${conf.orderId ?? "unknown"}.`,
        status: 409,
        nextStep: "Use track_order to view the existing order.",
        details: { order_id: conf.orderId },
      });
    }

    if (conf.expiresAt.getTime() <= Date.now()) {
      throw new ServiceError({
        code: "CONFIRMATION_EXPIRED",
        message: "This confirmation has expired",
        status: 409,
        nextStep: "Call preview_order to get a fresh confirmation.",
      });
    }

    const [cart] = await tx
      .select()
      .from(carts)
      .where(and(eq(carts.id, conf.cartId), eq(carts.userId, user.id)))
      .limit(1);

    if (!cart || cart.version !== conf.cartVersion || !cart.restaurantId) {
      throw new ServiceError({
        code: "CONFIRMATION_STALE",
        message: "Your cart changed after this preview was created.",
        status: 409,
        nextStep: "Call preview_order again to confirm the updated cart.",
      });
    }

    const [rest] = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);

    if (!rest || !isRestaurantAvailable(rest)) {
      throw new ServiceError({
        code: "RESTAURANT_CLOSED",
        message: `${rest?.name ?? "Restaurant"} is currently closed`,
        status: 409,
        nextStep: "Choose an open restaurant and try again.",
      });
    }

    const dishIds = conf.snapshot.items.map((i) => i.dishId);
    const currentDishes = await tx
      .select()
      .from(dishes)
      .where(inArray(dishes.id, dishIds));
    const dishMap = new Map(currentDishes.map((d) => [d.id, d]));

    const constraints = mergeConstraints(
      { diet: user.diet, allergens: user.allergens },
      {
        diet: conf.snapshot.constraints.diet,
        allergens: conf.snapshot.constraints.allergens,
        maxTotalPaise: conf.snapshot.constraints.maxTotalPaise,
      },
    );

    let recomputedTotalPaise = 0;
    const finalItems: Array<{ dishId: string; name: string; unitPricePaise: number; quantity: number; prepMinutes: number }> = [];
    for (const item of conf.snapshot.items) {
      const liveDish = dishMap.get(item.dishId);
      if (!liveDish) {
        throw new ServiceError({
          code: "CONFIRMATION_STALE",
          message: `Dish ${item.dishId} is no longer available.`,
          status: 409,
          nextStep: "Update your cart and preview again.",
        });
      }
      const verdict = evaluate(liveDish, constraints);
      if (!verdict.allowed) {
        throw new ServiceError({
          code: "POLICY_BLOCKED",
          message: `Dish "${sanitizeDisplayText(liveDish.name, 80)}" is blocked by ${verdict.reasons.join(", ")}`,
          status: 422,
          nextStep: "Remove the blocked dish and preview again.",
          details: { dish_id: liveDish.id, reasons: verdict.reasons },
        });
      }
      if (liveDish.pricePaise !== item.unitPricePaise) {
        throw new ServiceError({
          code: "CONFIRMATION_STALE",
          message: `Price changed for "${sanitizeDisplayText(liveDish.name, 80)}".`,
          status: 409,
          nextStep: "Call preview_order to confirm the updated price.",
        });
      }
      recomputedTotalPaise += liveDish.pricePaise * item.quantity;
      finalItems.push({
        dishId: liveDish.id,
        name: sanitizeDisplayText(liveDish.name, 100),
        unitPricePaise: liveDish.pricePaise,
        quantity: item.quantity,
        prepMinutes: liveDish.prepMinutes,
      });
    }

    if (constraints.maxTotalPaise !== undefined && recomputedTotalPaise > constraints.maxTotalPaise) {
      throw new ServiceError({
        code: "MAX_TOTAL_EXCEEDED",
        message: `Total ₹${paiseToRupees(recomputedTotalPaise)} exceeds limit ₹${paiseToRupees(constraints.maxTotalPaise)}.`,
        status: 422,
        nextStep: "Reduce items or adjust the budget limit.",
      });
    }

    const requiredAcks = computeRequiredAcks(recomputedTotalPaise, user.budgetPaise);
    const ackSet = new Set(acknowledge.map((a) => a.trim().toUpperCase()));
    const missingAcks = requiredAcks.filter((ack) => !ackSet.has(ack));
    if (missingAcks.length > 0) {
      throw new ServiceError({
        code: "ACK_REQUIRED",
        message: `Additional acknowledgement required (${missingAcks.join(", ")}) for total ₹${paiseToRupees(recomputedTotalPaise)}.`,
        status: 409,
        nextStep: `Show the user the total ₹${paiseToRupees(recomputedTotalPaise)} and re-submit with acknowledge: [${missingAcks.map((a) => `"${a}"`).join(", ")}].`,
        details: { missing_acks: missingAcks, total_rupees: paiseToRupees(recomputedTotalPaise) },
      });
    }

    const etaMinutes = cartEtaMinutes(
      finalItems.map((i) => i.prepMinutes),
      { lat: rest.lat, lng: rest.lng },
      { lat: user.lat, lng: user.lng },
      env.TRAVEL_SPEED_KMPH,
    );

    const [createdOrder] = await tx
      .insert(orders)
      .values({
        userId: user.id,
        restaurantId: rest.id,
        totalPaise: recomputedTotalPaise,
        etaMinutes,
        simSpeed: env.ORDER_SIM_SPEED,
      })
      .returning();

    if (!createdOrder) {
      throw new Error("Failed to insert order");
    }

    await tx.insert(orderItems).values(
      finalItems.map((i) => ({
        orderId: createdOrder.id,
        dishId: i.dishId,
        name: i.name,
        unitPricePaise: i.unitPricePaise,
        quantity: i.quantity,
      })),
    );

    await tx
      .update(confirmations)
      .set({
        consumedAt: new Date(),
        givenAcks: Array.from(ackSet),
        orderId: createdOrder.id,
      })
      .where(eq(confirmations.id, conf.id));

    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await tx
      .update(carts)
      .set({
        restaurantId: null,
        constraints: {},
        version: sql`${carts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id));

    const derived = deriveOrderState({
      placedAt: createdOrder.placedAt,
      cancelledAt: createdOrder.cancelledAt,
      etaMinutes: createdOrder.etaMinutes,
      simSpeed: createdOrder.simSpeed,
    });

    return {
      order_id: createdOrder.id,
      status: derived.status,
      restaurant_id: rest.id,
      restaurant_name: sanitizeDisplayText(rest.name, 80),
      total_rupees: paiseToRupees(createdOrder.totalPaise),
      eta_minutes: createdOrder.etaMinutes,
      placed_at: createdOrder.placedAt.toISOString(),
    };
  });
}

export async function trackOrder(user: AuthenticatedUser, orderId?: string) {
  const db = getDb();
  const query = orderId
    ? and(eq(orders.userId, user.id), eq(orders.id, orderId))
    : eq(orders.userId, user.id);

  const [order] = await db
    .select()
    .from(orders)
    .where(query)
    .orderBy(desc(orders.placedAt))
    .limit(1);

  if (!order) {
    throw new ServiceError({
      code: "NOT_FOUND",
      message: orderId ? `Order ${orderId} not found` : "No orders found yet",
      status: 404,
      nextStep: "Place an order first before tracking.",
    });
  }

  const [rest] = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId))
    .limit(1);

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  const state = deriveOrderState({
    placedAt: order.placedAt,
    cancelledAt: order.cancelledAt,
    etaMinutes: order.etaMinutes,
    simSpeed: order.simSpeed,
  });

  return {
    order_id: order.id,
    restaurant_id: order.restaurantId,
    restaurant_name: sanitizeDisplayText(rest?.name ?? order.restaurantId, 80),
    status: state.status,
    can_cancel: state.canCancel,
    minutes_left: state.minutesLeft,
    total_rupees: paiseToRupees(order.totalPaise),
    placed_at: order.placedAt.toISOString(),
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
    timeline: state.timeline,
    items: items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unit_price_rupees: paiseToRupees(i.unitPricePaise),
    })),
  };
}

export async function listOrders(user: AuthenticatedUser) {
  const db = getDb();
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(10);

  return rows.map((order) => {
    const state = deriveOrderState({
      placedAt: order.placedAt,
      cancelledAt: order.cancelledAt,
      etaMinutes: order.etaMinutes,
      simSpeed: order.simSpeed,
    });
    return {
      order_id: order.id,
      restaurant_id: order.restaurantId,
      status: state.status,
      can_cancel: state.canCancel,
      minutes_left: state.minutesLeft,
      total_rupees: paiseToRupees(order.totalPaise),
      placed_at: order.placedAt.toISOString(),
    };
  });
}

export async function cancelOrder(user: AuthenticatedUser, orderId: string) {
  const db = getDb();
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.userId, user.id), eq(orders.id, orderId)))
    .limit(1);

  if (!order) {
    throw new ServiceError({
      code: "NOT_FOUND",
      message: `Order ${orderId} not found`,
      status: 404,
      nextStep: "Verify the order ID with track_order.",
    });
  }

  const current = deriveOrderState({
    placedAt: order.placedAt,
    cancelledAt: order.cancelledAt,
    etaMinutes: order.etaMinutes,
    simSpeed: order.simSpeed,
  });

  if (current.status === "CANCELLED") {
    return {
      order_id: order.id,
      status: "CANCELLED",
      message: "Order was already cancelled.",
    };
  }

  if (!current.canCancel) {
    throw new ServiceError({
      code: "ORDER_NOT_CANCELLABLE",
      message: `Cannot cancel order in status ${current.status}. Only PLACED and ACCEPTED orders can be cancelled.`,
      status: 409,
      nextStep: "Track the order for delivery status.",
      details: { status: current.status },
    });
  }

  await db
    .update(orders)
    .set({ cancelledAt: new Date() })
    .where(and(eq(orders.id, order.id), eq(orders.userId, user.id)));

  return {
    order_id: order.id,
    status: "CANCELLED",
    message: "Order cancelled.",
  };
}

export function getBudgetRupeesForUser(user: AuthenticatedUser): number | null {
  return user.budgetPaise !== null ? paiseToRupees(user.budgetPaise) : null;
}

export { rupeesToPaise };
