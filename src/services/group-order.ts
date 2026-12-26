import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { dishes, groupOrderItems, groupOrders, profiles, restaurants } from "@/db/schema";
import { paiseToRupees } from "@/core/money";
import { evaluate } from "@/core/policy";
import { sanitizeDisplayText } from "@/core/sanitize";
import type { AuthenticatedUser } from "./auth";
import { addToCart } from "./cart";
import { isRestaurantAvailable } from "./catalog";
import { ServiceError } from "./errors";

const GROUP_TTL_MS = 2 * 60 * 60 * 1000;

export async function createGroupOrder(host: AuthenticatedUser, restaurantId: string) {
  const db = getDb();
  const [rest] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      isOpen: restaurants.isOpen,
      openHours: restaurants.openHours,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!rest) {
    throw new ServiceError({
      code: "NOT_FOUND",
      message: `Restaurant ${restaurantId} not found`,
      status: 404,
      nextStep: "Choose a valid restaurant first.",
    });
  }
  if (!isRestaurantAvailable(rest)) {
    throw new ServiceError({
      code: "RESTAURANT_CLOSED",
      message: `${rest.name} is currently closed`,
      status: 409,
      nextStep: "Pick an open restaurant to start a group order.",
    });
  }

  const code = `grp_${crypto.randomBytes(6).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + GROUP_TTL_MS);

  await db.insert(groupOrders).values({
    code,
    hostUserId: host.id,
    restaurantId: rest.id,
    status: "OPEN",
    expiresAt,
  });

  return {
    code,
    restaurant_id: rest.id,
    restaurant_name: sanitizeDisplayText(rest.name, 80),
    expires_at: expiresAt.toISOString(),
    share_path: `/group/${code}`,
  };
}

export async function getGroupOrderByCode(code: string, viewerUserId?: string) {
  const db = getDb();
  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.code, code))
    .limit(1);

  if (!group) {
    throw new ServiceError({
      code: "NOT_FOUND",
      message: "Group order link not found.",
      status: 404,
      nextStep: "Check the link with the host.",
    });
  }

  const [rest] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      isOpen: restaurants.isOpen,
      openHours: restaurants.openHours,
    })
    .from(restaurants)
    .where(eq(restaurants.id, group.restaurantId))
    .limit(1);

  const [hostProfile] = await db
    .select({ diet: profiles.diet, allergens: profiles.allergens })
    .from(profiles)
    .where(eq(profiles.userId, group.hostUserId))
    .limit(1);

  const menuRows = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, group.restaurantId));

  const safeMenu = menuRows
    .filter((d) =>
      evaluate(d, {
        diet: hostProfile?.diet ?? "nonveg",
        allergens: hostProfile?.allergens ?? [],
      }).allowed,
    )
    .sort((a, b) => a.pricePaise - b.pricePaise)
    .map((d) => ({
      id: d.id,
      name: sanitizeDisplayText(d.name, 100),
      veg_type: d.vegType,
      spice_level: d.spiceLevel,
      price_rupees: paiseToRupees(d.pricePaise),
    }));

  const items = await db
    .select()
    .from(groupOrderItems)
    .where(eq(groupOrderItems.groupOrderId, group.id))
    .orderBy(asc(groupOrderItems.addedAt));

  const totalPaise = items.reduce((sum, i) => sum + i.unitPricePaise * i.quantity, 0);
  const expired = group.expiresAt.getTime() <= Date.now();

  return {
    code: group.code,
    status: expired && group.status === "OPEN" ? "EXPIRED" : group.status,
    is_host: viewerUserId === group.hostUserId,
    expires_at: group.expiresAt.toISOString(),
    restaurant: rest
      ? {
          id: rest.id,
          name: sanitizeDisplayText(rest.name, 80),
          city: rest.city,
          cuisine: rest.cuisine,
          is_open: isRestaurantAvailable(rest),
        }
      : null,
    host_constraints: {
      diet: hostProfile?.diet ?? "nonveg",
      allergens: hostProfile?.allergens ?? [],
    },
    items: items.map((i) => ({
      id: i.id,
      participant_name: sanitizeDisplayText(i.participantName, 40),
      dish_id: i.dishId,
      dish_name: sanitizeDisplayText(i.dishName, 100),
      quantity: i.quantity,
      unit_price_rupees: paiseToRupees(i.unitPricePaise),
      line_total_rupees: paiseToRupees(i.unitPricePaise * i.quantity),
    })),
    total_rupees: paiseToRupees(totalPaise),
    menu: safeMenu,
  };
}

export async function addGroupOrderItem(
  code: string,
  input: { participantName: string; dishId: string; quantity: number },
) {
  const db = getDb();
  const [group] = await db
    .select()
    .from(groupOrders)
    .where(eq(groupOrders.code, code))
    .limit(1);

  if (!group || group.status !== "OPEN" || group.expiresAt.getTime() <= Date.now()) {
    throw new ServiceError({
      code: "CONFLICT",
      message: "This group order is closed or expired.",
      status: 409,
      nextStep: "Ask the host to start a new group order.",
    });
  }

  const [dish] = await db
    .select()
    .from(dishes)
    .where(and(eq(dishes.id, input.dishId), eq(dishes.restaurantId, group.restaurantId)))
    .limit(1);

  if (!dish) {
    throw new ServiceError({
      code: "NOT_FOUND",
      message: "Dish not found on this restaurant's menu.",
      status: 404,
      nextStep: "Choose a dish from the group menu.",
    });
  }

  const [hostProfile] = await db
    .select({ diet: profiles.diet, allergens: profiles.allergens })
    .from(profiles)
    .where(eq(profiles.userId, group.hostUserId))
    .limit(1);

  // Enforce the host's diet and allergen floor on shared links too.
  const verdict = evaluate(dish, {
    diet: hostProfile?.diet ?? "nonveg",
    allergens: hostProfile?.allergens ?? [],
  });
  if (!verdict.allowed) {
    throw new ServiceError({
      code: "POLICY_BLOCKED",
      message: `Blocked by host safety rules (${verdict.reasons.join(", ")}).`,
      status: 422,
      nextStep: "Pick a safe dish from the menu shown.",
    });
  }

  await db.insert(groupOrderItems).values({
    groupOrderId: group.id,
    participantName: sanitizeDisplayText(input.participantName, 40) || "Guest",
    dishId: dish.id,
    dishName: sanitizeDisplayText(dish.name, 100),
    unitPricePaise: dish.pricePaise,
    quantity: input.quantity,
  });

  return getGroupOrderByCode(code);
}

export async function mergeGroupOrderIntoHostCart(host: AuthenticatedUser, code: string) {
  const db = getDb();
  const [group] = await db
    .select()
    .from(groupOrders)
    .where(and(eq(groupOrders.code, code), eq(groupOrders.hostUserId, host.id)))
    .limit(1);

  if (!group) {
    throw new ServiceError({
      code: "NOT_FOUND",
      message: "Group order not found for your account.",
      status: 404,
      nextStep: "Only the host can merge a group order into their cart.",
    });
  }

  const items = await db
    .select()
    .from(groupOrderItems)
    .where(eq(groupOrderItems.groupOrderId, group.id));

  if (items.length === 0) {
    throw new ServiceError({
      code: "CART_EMPTY",
      message: "No items have been added to this group order yet.",
      status: 400,
      nextStep: "Share the link so friends can add dishes first.",
    });
  }

  // Merge using addToCart so policy, single-restaurant, and confirmation versioning all hold.
  let first = true;
  let lastCart = null;
  for (const item of items) {
    lastCart = await addToCart(host, {
      dishId: item.dishId,
      quantity: item.quantity,
      mode: "add",
      replaceCart: first,
    });
    first = false;
  }

  await db
    .update(groupOrders)
    .set({ status: "MERGED" })
    .where(eq(groupOrders.id, group.id));

  return { cart: lastCart, merged_items: items.length };
}
