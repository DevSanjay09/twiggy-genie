import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, type DbOrTx } from "@/db";
import { cartItems, carts, dishes, restaurants, type CartConstraints } from "@/db/schema";
import { cartEtaMinutes } from "@/core/eta";
import { paiseToRupees, rupeesToPaise } from "@/core/money";
import { evaluate, mergeConstraints } from "@/core/policy";
import { sanitizeDisplayText } from "@/core/sanitize";
import type { Constraints } from "@/core/types";
import { getEnv } from "@/lib/env";
import type { AuthenticatedUser } from "./auth";
import { isRestaurantAvailable } from "./catalog";
import { ServiceError } from "./errors";

export const HIGH_VALUE_THRESHOLD_PAISE = 200_000;

export interface CartDishItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price_rupees: number;
  unit_price_paise: number;
  line_total_rupees: number;
  prep_minutes: number;
  veg_type: string;
  spice_level: number;
}

export interface CartView {
  cart_id: string;
  version: number;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: CartDishItem[];
  total_rupees: number;
  total_paise: number;
  eta_minutes: number;
  active_constraints: {
    diet: string;
    allergens: string[];
    max_total_rupees?: number;
  };
  warnings: string[];
}

export async function getOrCreateCartRow(db: DbOrTx, userId: string) {
  const existing = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  if (existing[0]) return existing[0];

  const inserted = await db
    .insert(carts)
    .values({ userId, version: 1, constraints: {} })
    .onConflictDoNothing({ target: carts.userId })
    .returning();
  if (inserted[0]) return inserted[0];

  const retry = await db.select().from(carts).where(eq(carts.userId, userId)).limit(1);
  if (!retry[0]) throw new Error("Failed to load or create cart");
  return retry[0];
}

export function effectiveCartConstraints(
  user: AuthenticatedUser,
  cartConstraints: CartConstraints,
  extra?: { excludeAllergens?: string[]; maxTotalRupees?: number },
): Constraints {
  const floor: Constraints = {
    diet: user.diet,
    allergens: user.allergens,
  };
  const withCart = mergeConstraints(floor, {
    diet: cartConstraints.diet,
    allergens: cartConstraints.allergens,
    maxTotalPaise: cartConstraints.maxTotalPaise,
  });
  return mergeConstraints(withCart, {
    allergens: extra?.excludeAllergens,
    maxTotalPaise: extra?.maxTotalRupees !== undefined ? rupeesToPaise(extra.maxTotalRupees) : undefined,
  });
}

export async function buildCartView(
  db: DbOrTx,
  user: AuthenticatedUser,
  cartRow?: typeof carts.$inferSelect,
): Promise<CartView> {
  const env = getEnv();
  const cart = cartRow ?? (await getOrCreateCartRow(db, user.id));
  const constraints = effectiveCartConstraints(user, cart.constraints);

  const items = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      pricePaise: dishes.pricePaise,
      prepMinutes: dishes.prepMinutes,
      vegType: dishes.vegType,
      spiceLevel: dishes.spiceLevel,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      restaurantId: dishes.restaurantId,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cart.id));

  let restaurantName: string | null = null;
  let etaMinutes = 0;
  const warnings: string[] = [];

  if (cart.restaurantId) {
    const [rest] = await db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        lat: restaurants.lat,
        lng: restaurants.lng,
        isOpen: restaurants.isOpen,
        openHours: restaurants.openHours,
      })
      .from(restaurants)
      .where(eq(restaurants.id, cart.restaurantId))
      .limit(1);

    if (rest) {
      restaurantName = sanitizeDisplayText(rest.name, 80);
      if (!isRestaurantAvailable(rest)) {
        warnings.push("RESTAURANT_CLOSED");
      }
      if (items.length > 0) {
        etaMinutes = cartEtaMinutes(
          items.map((i) => i.prepMinutes),
          { lat: rest.lat, lng: rest.lng },
          { lat: user.lat, lng: user.lng },
          env.TRAVEL_SPEED_KMPH,
        );
      }
    }
  }

  let totalPaise = 0;
  const formattedItems: CartDishItem[] = items.map((i) => {
    const linePaise = i.pricePaise * i.quantity;
    totalPaise += linePaise;
    return {
      dish_id: i.dishId,
      name: sanitizeDisplayText(i.name, 100),
      quantity: i.quantity,
      unit_price_rupees: paiseToRupees(i.pricePaise),
      unit_price_paise: i.pricePaise,
      line_total_rupees: paiseToRupees(linePaise),
      prep_minutes: i.prepMinutes,
      veg_type: i.vegType,
      spice_level: i.spiceLevel,
    };
  });

  if (totalPaise > HIGH_VALUE_THRESHOLD_PAISE) {
    warnings.push("HIGH_VALUE_REQUIRES_SECOND_CONFIRMATION");
  }
  if (user.budgetPaise !== null && totalPaise > user.budgetPaise) {
    warnings.push("OVER_PROFILE_BUDGET");
  }

  return {
    cart_id: cart.id,
    version: cart.version,
    restaurant_id: cart.restaurantId,
    restaurant_name: restaurantName,
    items: formattedItems,
    total_rupees: paiseToRupees(totalPaise),
    total_paise: totalPaise,
    eta_minutes: etaMinutes,
    active_constraints: {
      diet: constraints.diet,
      allergens: constraints.allergens,
      ...(constraints.maxTotalPaise !== undefined
        ? { max_total_rupees: paiseToRupees(constraints.maxTotalPaise) }
        : {}),
    },
    warnings,
  };
}

export async function viewCart(user: AuthenticatedUser): Promise<CartView> {
  return buildCartView(getDb(), user);
}

export interface AddToCartInput {
  dishId: string;
  quantity: number;
  mode?: "add" | "set";
  replaceDishId?: string;
  replaceCart?: boolean;
  maxTotal?: number;
  excludeAllergens?: string[];
}

export async function addToCart(user: AuthenticatedUser, input: AddToCartInput): Promise<CartView> {
  const db = getDb();
  const mode = input.mode ?? "add";

  return db.transaction(async (tx) => {
    const cart = await getOrCreateCartRow(tx, user.id);
    const [dish] = await tx.select().from(dishes).where(eq(dishes.id, input.dishId)).limit(1);
    if (!dish) {
      throw new ServiceError({
        code: "NOT_FOUND",
        message: `Dish ${input.dishId} not found`,
        status: 404,
        nextStep: "Call get_menu or search_restaurants to get valid dish IDs.",
      });
    }

    const [rest] = await tx
      .select({
        id: restaurants.id,
        name: restaurants.name,
        isOpen: restaurants.isOpen,
        openHours: restaurants.openHours,
      })
      .from(restaurants)
      .where(eq(restaurants.id, dish.restaurantId))
      .limit(1);

    if (!rest || !isRestaurantAvailable(rest)) {
      throw new ServiceError({
        code: "RESTAURANT_CLOSED",
        message: `${rest?.name ?? "Restaurant"} is currently closed`,
        status: 409,
        nextStep: "Pick a dish from an open restaurant.",
      });
    }

    const nextConstraints = effectiveCartConstraints(user, cart.constraints, {
      excludeAllergens: input.excludeAllergens,
      maxTotalRupees: input.maxTotal,
    });

    // Enforce policy when adding or keeping a dish (>0 quantity)
    if (input.quantity > 0 || mode === "add") {
      const verdict = evaluate(dish, nextConstraints);
      if (!verdict.allowed) {
        throw new ServiceError({
          code: "POLICY_BLOCKED",
          message: `Cannot add "${sanitizeDisplayText(dish.name, 80)}": blocked by ${verdict.reasons.join(", ")}`,
          status: 422,
          nextStep: "Choose a safe dish that matches your diet and allergen constraints.",
          details: { reasons: verdict.reasons },
        });
      }
    }

    let clearingCart = false;
    if (cart.restaurantId && cart.restaurantId !== dish.restaurantId) {
      if (!input.replaceCart) {
        throw new ServiceError({
          code: "CART_RESTAURANT_CONFLICT",
          message: `Your cart already has items from another restaurant (${cart.restaurantId}).`,
          status: 409,
          nextStep: "Pass replace_cart: true to clear the existing cart and switch restaurants.",
          details: { current_restaurant_id: cart.restaurantId, requested_restaurant_id: dish.restaurantId },
        });
      }
      clearingCart = true;
    }

    if (clearingCart) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    }

    if (input.replaceDishId && !clearingCart) {
      await tx
        .delete(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.replaceDishId)));
    }

    const existingItemRows = await tx
      .select()
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)))
      .limit(1);
    const existingQty = clearingCart ? 0 : (existingItemRows[0]?.quantity ?? 0);
    const finalQty = mode === "set" ? input.quantity : existingQty + input.quantity;

    if (finalQty <= 0) {
      await tx
        .delete(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)));
    } else {
      await tx
        .insert(cartItems)
        .values({ cartId: cart.id, dishId: dish.id, quantity: finalQty })
        .onConflictDoUpdate({
          target: [cartItems.cartId, cartItems.dishId],
          set: { quantity: finalQty },
        });
    }

    const remaining = await tx
      .select({ dishId: cartItems.dishId, quantity: cartItems.quantity })
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id));

    // Check maxTotal limit across the entire cart before committing
    if (nextConstraints.maxTotalPaise !== undefined && remaining.length > 0) {
      const ids = remaining.map((r) => r.dishId);
      const priceRows = await tx
        .select({ id: dishes.id, pricePaise: dishes.pricePaise })
        .from(dishes)
        .where(inArray(dishes.id, ids));
      const priceMap = new Map(priceRows.map((r) => [r.id, r.pricePaise]));
      const projectedTotal = remaining.reduce(
        (sum, item) => sum + (priceMap.get(item.dishId) ?? 0) * item.quantity,
        0,
      );
      if (projectedTotal > nextConstraints.maxTotalPaise) {
        throw new ServiceError({
          code: "MAX_TOTAL_EXCEEDED",
          message: `Cart total ₹${paiseToRupees(projectedTotal)} exceeds your limit of ₹${paiseToRupees(nextConstraints.maxTotalPaise)}.`,
          status: 422,
          nextStep: "Reduce quantity, choose a cheaper dish, or relax the budget limit.",
          details: {
            projected_total_rupees: paiseToRupees(projectedTotal),
            max_total_rupees: paiseToRupees(nextConstraints.maxTotalPaise),
          },
        });
      }
    }

    const storedConstraints: CartConstraints = {
      ...(nextConstraints.diet ? { diet: nextConstraints.diet } : {}),
      allergens: nextConstraints.allergens,
      ...(nextConstraints.maxTotalPaise !== undefined
        ? { maxTotalPaise: nextConstraints.maxTotalPaise }
        : {}),
    };

    const [updatedCart] = await tx
      .update(carts)
      .set({
        restaurantId: remaining.length === 0 ? null : dish.restaurantId,
        constraints: remaining.length === 0 ? {} : storedConstraints,
        version: sql`${carts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(carts.id, cart.id), eq(carts.userId, user.id)))
      .returning();

    return buildCartView(tx, user, updatedCart);
  });
}

export async function clearCart(user: AuthenticatedUser): Promise<CartView> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const cart = await getOrCreateCartRow(tx, user.id);
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    const [updated] = await tx
      .update(carts)
      .set({
        restaurantId: null,
        constraints: {},
        version: sql`${carts.version} + 1`,
        updatedAt: new Date(),
      })
      .where(and(eq(carts.id, cart.id), eq(carts.userId, user.id)))
      .returning();
    return buildCartView(tx, user, updated);
  });
}
