import { detectAllergensInName, normalizeAllergen, normalizeAllergens } from "./allergens";
import type { Constraints, Diet, DishForPolicy, PolicyReason, PolicyResult } from "./types";

const DIET_STRICTNESS: Record<Diet, number> = {
  jain: 3,
  veg: 2,
  eggetarian: 1,
  nonveg: 0,
};

export function stricterDiet(a: Diet, b?: Diet): Diet {
  if (!b) return a;
  return DIET_STRICTNESS[b] > DIET_STRICTNESS[a] ? b : a;
}

/**
 * Constraints only tighten: profile diet/allergens are the floor, and any
 * chat or tool constraints are unioned on top (never loosened).
 */
export function mergeConstraints(
  floor: Constraints,
  extra?: Partial<Constraints>,
): Constraints {
  const diet = stricterDiet(floor.diet, extra?.diet);
  const allergens = normalizeAllergens([
    ...floor.allergens,
    ...(extra?.allergens ?? []),
  ]);

  let maxTotalPaise = floor.maxTotalPaise;
  if (extra?.maxTotalPaise !== undefined) {
    maxTotalPaise =
      maxTotalPaise === undefined
        ? extra.maxTotalPaise
        : Math.min(maxTotalPaise, extra.maxTotalPaise);
  }

  return { diet, allergens, maxTotalPaise };
}

function hasEgg(dish: DishForPolicy, normalizedDishAllergens: string[]): boolean {
  if (dish.vegType === "egg") return true;
  if (normalizedDishAllergens.includes("egg")) return true;
  return detectAllergensInName(dish.name).includes("egg");
}

/**
 * Single source of truth for whether a dish is safe for a user's constraints.
 * Fail closed when allergen metadata is missing or unreadable.
 */
export function evaluate(dish: DishForPolicy, constraints: Constraints): PolicyResult {
  const reasons: PolicyReason[] = [];
  const userAllergens = normalizeAllergens(constraints.allergens);
  const hasAnyAllergy = userAllergens.length > 0;

  // Distinguish known empty [] (valid in dataset) from missing/unreadable data.
  if (dish.allergens === null || dish.allergens === undefined) {
    if (hasAnyAllergy) {
      reasons.push("allergen:missing_data");
    }
    if (constraints.diet === "jain" || constraints.diet === "veg") {
      if (dish.vegType !== "veg") {
        reasons.push(`diet:${constraints.diet}_blocks_${dish.vegType}`);
      } else if (constraints.diet === "jain" && !dish.jainFriendly) {
        reasons.push("diet:not_jain_friendly");
      }
      if (detectAllergensInName(dish.name).includes("egg")) {
        reasons.push("diet:contains_egg");
      }
    }
    return { allowed: reasons.length === 0, reasons };
  }

  if (!Array.isArray(dish.allergens) || dish.allergens.some((a) => typeof a !== "string")) {
    if (hasAnyAllergy) {
      reasons.push("allergen:unreadable_data");
    }
    return { allowed: reasons.length === 0, reasons };
  }

  const dishAllergens = normalizeAllergens(dish.allergens.map(normalizeAllergen));
  const dishNameAllergens = detectAllergensInName(dish.name);
  const eggPresent = hasEgg(dish, dishAllergens);

  switch (constraints.diet) {
    case "jain":
      if (dish.vegType !== "veg") reasons.push(`diet:jain_blocks_${dish.vegType}`);
      if (!dish.jainFriendly) reasons.push("diet:not_jain_friendly");
      if (eggPresent) reasons.push("diet:jain_blocks_egg");
      break;
    case "veg":
      if (dish.vegType !== "veg") reasons.push(`diet:veg_blocks_${dish.vegType}`);
      if (eggPresent) reasons.push("diet:veg_blocks_egg");
      break;
    case "eggetarian":
      if (dish.vegType === "nonveg") reasons.push("diet:eggetarian_blocks_nonveg");
      break;
    case "nonveg":
      break;
  }

  for (const allergen of userAllergens) {
    const inTag = dishAllergens.includes(allergen);
    const inName = dishNameAllergens.includes(allergen as (typeof dishNameAllergens)[number]);
    const eggImplied = allergen === "egg" && eggPresent;
    if (inTag || inName || eggImplied) {
      reasons.push(`allergen:${allergen}`);
    }
  }

  return {
    allowed: reasons.length === 0,
    reasons,
  };
}
