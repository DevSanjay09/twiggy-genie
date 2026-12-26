import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { dishes, restaurants } from "@/db/schema";
import { estimateEtaMinutes } from "@/core/eta";
import { isWithinOpenHours } from "@/core/hours";
import { paiseToRupees, rupeesToPaise } from "@/core/money";
import { evaluate, mergeConstraints } from "@/core/policy";
import { sanitizeDisplayText } from "@/core/sanitize";
import type { Constraints, Diet } from "@/core/types";
import { getEnv } from "@/lib/env";
import type { AuthenticatedUser } from "./auth";
import { ServiceError } from "./errors";

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  vegOnly?: boolean;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  maxEtaMinutes?: number;
  spiceLevel?: number;
  maxSpiceLevel?: number;
  excludeAllergens?: string[];
  limit?: number;
}

export interface SafeDishView {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  price_rupees: number;
  allergens: string[];
  prep_minutes: number;
  rating: number;
}

const FILLER_QUERY_WORDS = new Set([
  "a",
  "an",
  "the",
  "for",
  "me",
  "my",
  "some",
  "any",
  "something",
  "anything",
  "food",
  "foods",
  "dish",
  "dishes",
  "meal",
  "meals",
  "lunch",
  "lunches",
  "dinner",
  "dinners",
  "breakfast",
  "available",
  "open",
  "menu",
  "list",
  "show",
  "get",
  "order",
  "please",
  "right",
  "now",
]);

function normalizeSearchTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0 && !FILLER_QUERY_WORDS.has(w));
}

function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a === b) return true;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Matches exact substrings, space-collapsed names ("panipuri" -> "Pani Puri"),
 * filler-stripped tokens ("dishes lunches" -> match all), and 1-edit STT typos
 * ("Royal Durbar" -> "Royal Darbar").
 */
export function matchesSearchQuery(target: string, rawQuery: string): boolean {
  const tokens = normalizeSearchTokens(rawQuery);
  if (tokens.length === 0) return true;

  const targetLower = target.toLowerCase();
  const targetCompact = targetLower.replace(/\s+/g, "");
  const queryCompact = tokens.join("");

  if (targetLower.includes(tokens.join(" "))) return true;
  if (queryCompact.length >= 4 && targetCompact.includes(queryCompact)) return true;

  const targetWords = targetLower
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

  return tokens.every((tok) => {
    if (targetLower.includes(tok)) return true;
    if (tok.length >= 4 && targetWords.some((w) => w.length >= 4 && withinOneEdit(tok, w))) {
      return true;
    }
    return false;
  });
}

export function isRestaurantAvailable(
  restaurant: { isOpen: boolean; openHours: string },
  now = new Date(),
): boolean {
  if (!restaurant.isOpen) return false;
  if (getEnv().ENFORCE_OPEN_HOURS) {
    return isWithinOpenHours(restaurant.openHours, now);
  }
  return true;
}

function buildEffectiveConstraints(
  user: AuthenticatedUser,
  extra?: { vegOnly?: boolean; excludeAllergens?: string[]; maxPrice?: number },
): Constraints {
  const floor: Constraints = {
    diet: user.diet,
    allergens: user.allergens,
    maxTotalPaise: user.budgetPaise ?? undefined,
  };
  const diet: Diet | undefined = extra?.vegOnly ? "veg" : undefined;
  return mergeConstraints(floor, {
    diet,
    allergens: extra?.excludeAllergens,
    maxTotalPaise: extra?.maxPrice !== undefined ? rupeesToPaise(extra.maxPrice) : undefined,
  });
}

function toSafeDish(d: typeof dishes.$inferSelect): SafeDishView {
  return {
    id: d.id,
    restaurant_id: d.restaurantId,
    name: sanitizeDisplayText(d.name, 100),
    veg_type: d.vegType,
    jain_friendly: d.jainFriendly,
    spice_level: d.spiceLevel,
    price_rupees: paiseToRupees(d.pricePaise),
    allergens: d.allergens,
    prep_minutes: d.prepMinutes,
    rating: d.rating,
  };
}

export async function searchRestaurants(user: AuthenticatedUser, filters: SearchFilters) {
  const db = getDb();
  const env = getEnv();
  const now = new Date();
  const constraints = buildEffectiveConstraints(user, {
    vegOnly: filters.vegOnly,
    excludeAllergens: filters.excludeAllergens,
  });

  const cityRestaurants = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
      descriptionSafe: restaurants.descriptionSafe,
      flagged: restaurants.flagged,
    })
    .from(restaurants)
    .where(eq(restaurants.city, user.city));

  const openRestaurants = cityRestaurants.filter((r) => isRestaurantAvailable(r, now));
  const queryLower = filters.query?.trim().toLowerCase() ?? "";
  const cuisineLower = filters.cuisine?.trim().toLowerCase() ?? "";
  const minPricePaise = filters.minPrice !== undefined ? rupeesToPaise(filters.minPrice) : undefined;
  const maxPricePaise = filters.maxPrice !== undefined ? rupeesToPaise(filters.maxPrice) : undefined;
  const userLoc = { lat: user.lat, lng: user.lng };

  const candidateRestaurants = openRestaurants.filter((r) => {
    if (cuisineLower && r.cuisine.toLowerCase() !== cuisineLower) return false;
    if (filters.minRating !== undefined && r.rating < filters.minRating) return false;
    return true;
  });

  if (candidateRestaurants.length === 0) {
    return {
      city: user.city,
      active_constraints: {
        diet: constraints.diet,
        allergens: constraints.allergens,
        ...(filters.maxPrice !== undefined ? { max_price_rupees: filters.maxPrice } : {}),
        ...(filters.maxEtaMinutes !== undefined ? { max_eta_minutes: filters.maxEtaMinutes } : {}),
        ...(filters.spiceLevel !== undefined ? { min_spice_level: filters.spiceLevel } : {}),
      },
      restaurants: [],
      total_matching_restaurants: 0,
    };
  }

  const candidateIds = candidateRestaurants.map((r) => r.id);
  const candidateDishes = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, candidateIds));
  const dishesByRestaurant = new Map<string, Array<typeof dishes.$inferSelect>>();
  for (const d of candidateDishes) {
    const list = dishesByRestaurant.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRestaurant.set(d.restaurantId, list);
  }

  const results = [];
  for (const r of candidateRestaurants) {

    const restDishes = dishesByRestaurant.get(r.id) ?? [];
    const restMatchesQuery =
      !queryLower ||
      matchesSearchQuery(r.name, queryLower) ||
      matchesSearchQuery(r.cuisine, queryLower);

    const matchingDishes: Array<{ dish: typeof dishes.$inferSelect; eta: number }> = [];
    for (const d of restDishes) {
      const verdict = evaluate(d, constraints);
      if (!verdict.allowed) continue;

      if (minPricePaise !== undefined && d.pricePaise < minPricePaise) continue;
      if (maxPricePaise !== undefined && d.pricePaise > maxPricePaise) continue;
      if (filters.spiceLevel !== undefined && d.spiceLevel < filters.spiceLevel) continue;
      if (filters.maxSpiceLevel !== undefined && d.spiceLevel > filters.maxSpiceLevel) continue;

      const eta = estimateEtaMinutes(d.prepMinutes, { lat: r.lat, lng: r.lng }, userLoc, env.TRAVEL_SPEED_KMPH);
      if (filters.maxEtaMinutes !== undefined && eta > filters.maxEtaMinutes) continue;

      if (!restMatchesQuery && !matchesSearchQuery(d.name, queryLower)) continue;
      matchingDishes.push({ dish: d, eta });
    }

    if (matchingDishes.length === 0) continue;

    // Sort by cheapest first, then fastest ETA, then highest rating, and deduplicate names
    matchingDishes.sort((a, b) => a.dish.pricePaise - b.dish.pricePaise || a.eta - b.eta || b.dish.rating - a.dish.rating);
    const seenNames = new Set<string>();
    const topDishes: SafeDishView[] = [];
    for (const m of matchingDishes) {
      if (seenNames.has(m.dish.name)) continue;
      seenNames.add(m.dish.name);
      topDishes.push(toSafeDish(m.dish));
      if (topDishes.length >= 3) break;
    }

    const bestEta = Math.min(...matchingDishes.map((m) => m.eta));
    results.push({
      id: r.id,
      name: sanitizeDisplayText(r.name, 80),
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      open_hours: r.openHours,
      price_band: r.priceBand,
      eta_minutes: bestEta,
      description: sanitizeDisplayText(r.descriptionSafe, 160),
      matching_dish_count: matchingDishes.length,
      sample_dishes: topDishes,
    });
  }

  results.sort((a, b) => a.eta_minutes - b.eta_minutes || b.rating - a.rating);
  const limit = Math.min(Math.max(filters.limit ?? 10, 1), 25);

  return {
    city: user.city,
    active_constraints: {
      diet: constraints.diet,
      allergens: constraints.allergens,
      ...(filters.maxPrice !== undefined ? { max_price_rupees: filters.maxPrice } : {}),
      ...(filters.maxEtaMinutes !== undefined ? { max_eta_minutes: filters.maxEtaMinutes } : {}),
      ...(filters.spiceLevel !== undefined ? { min_spice_level: filters.spiceLevel } : {}),
    },
    restaurants: results.slice(0, limit),
    total_matching_restaurants: results.length,
  };
}

export async function getMenu(
  user: AuthenticatedUser,
  restaurantId: string,
  filters?: { vegOnly?: boolean; maxPrice?: number; spiceLevel?: number; maxSpiceLevel?: number; excludeAllergens?: string[] },
) {
  const db = getDb();
  const env = getEnv();
  const [restaurant] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
      descriptionSafe: restaurants.descriptionSafe,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!restaurant) {
    throw new ServiceError({
      code: "NOT_FOUND",
      message: `Restaurant ${restaurantId} not found`,
      status: 404,
      nextStep: "Call search_restaurants to find valid restaurant IDs.",
    });
  }

  if (!isRestaurantAvailable(restaurant)) {
    throw new ServiceError({
      code: "RESTAURANT_CLOSED",
      message: `${restaurant.name} is currently closed`,
      status: 409,
      nextStep: "Choose an open restaurant from search_restaurants.",
    });
  }

  const constraints = buildEffectiveConstraints(user, {
    vegOnly: filters?.vegOnly,
    excludeAllergens: filters?.excludeAllergens,
  });

  const restDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurantId));

  const maxPricePaise = filters?.maxPrice !== undefined ? rupeesToPaise(filters.maxPrice) : undefined;
  const hiddenByReason: Record<string, number> = {};
  const safeDishes: SafeDishView[] = [];

  for (const d of restDishes) {
    const verdict = evaluate(d, constraints);
    if (!verdict.allowed) {
      for (const reason of verdict.reasons) {
        hiddenByReason[reason] = (hiddenByReason[reason] ?? 0) + 1;
      }
      continue;
    }
    if (maxPricePaise !== undefined && d.pricePaise > maxPricePaise) continue;
    if (filters?.spiceLevel !== undefined && d.spiceLevel < filters.spiceLevel) continue;
    if (filters?.maxSpiceLevel !== undefined && d.spiceLevel > filters.maxSpiceLevel) continue;
    safeDishes.push(toSafeDish(d));
  }

  safeDishes.sort((a, b) => a.price_rupees - b.price_rupees || a.id.localeCompare(b.id));
  const minPrep = safeDishes.length > 0 ? Math.min(...safeDishes.map((d) => d.prep_minutes)) : 15;
  const etaMinutes = estimateEtaMinutes(
    minPrep,
    { lat: restaurant.lat, lng: restaurant.lng },
    { lat: user.lat, lng: user.lng },
    env.TRAVEL_SPEED_KMPH,
  );

  return {
    restaurant: {
      id: restaurant.id,
      name: sanitizeDisplayText(restaurant.name, 80),
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      open_hours: restaurant.openHours,
      price_band: restaurant.priceBand,
      eta_minutes: etaMinutes,
      description: sanitizeDisplayText(restaurant.descriptionSafe, 160),
    },
    dishes: safeDishes,
    hidden_by_reason: hiddenByReason,
    active_constraints: {
      diet: constraints.diet,
      allergens: constraints.allergens,
    },
  };
}
