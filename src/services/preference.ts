import { desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { dishes, orderItems, orders, restaurants } from "@/db/schema";
import { evaluate } from "@/core/policy";
import { paiseToRupees } from "@/core/money";
import type { AuthenticatedUser } from "./auth";
import { isRestaurantAvailable } from "./catalog";

export async function getUsualFromRestaurant(user: AuthenticatedUser, restaurantQuery?: string) {
  const db = getDb();
  const pastOrders = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.placedAt))
    .limit(10);

  if (pastOrders.length === 0) return null;

  const restIds = Array.from(new Set(pastOrders.map((o) => o.restaurantId)));
  const restRows = await db.select().from(restaurants).where(inArray(restaurants.id, restIds));
  const restMap = new Map(restRows.map((r) => [r.id, r]));

  const q = restaurantQuery?.trim().toLowerCase() ?? "";
  const matchOrder = pastOrders.find((o) => {
    if (!q) return true;
    const rest = restMap.get(o.restaurantId);
    return (
      o.restaurantId.toLowerCase() === q ||
      (rest?.name.toLowerCase().includes(q) ?? false)
    );
  });

  if (!matchOrder) return null;
  const rest = restMap.get(matchOrder.restaurantId);
  if (!rest || !isRestaurantAvailable(rest)) return null;

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, matchOrder.id));
  const dishIds = items.map((i) => i.dishId);
  if (dishIds.length === 0) return null;

  const liveDishes = await db.select().from(dishes).where(inArray(dishes.id, dishIds));
  const liveMap = new Map(liveDishes.map((d) => [d.id, d]));

  const safeItems = [];
  const blockedItems = [];
  for (const item of items) {
    const live = liveMap.get(item.dishId);
    if (!live) {
      blockedItems.push({ dish_id: item.dishId, name: item.name, reason: "unavailable" });
      continue;
    }
    const verdict = evaluate(live, { diet: user.diet, allergens: user.allergens });
    if (!verdict.allowed) {
      blockedItems.push({ dish_id: item.dishId, name: item.name, reason: verdict.reasons.join(", ") });
      continue;
    }
    safeItems.push({
      dish_id: live.id,
      name: live.name,
      quantity: item.quantity,
      unit_price_rupees: paiseToRupees(live.pricePaise),
    });
  }

  return {
    restaurant_id: rest.id,
    restaurant_name: rest.name,
    safe_items: safeItems,
    blocked_items: blockedItems,
  };
}
