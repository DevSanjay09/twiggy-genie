import { describe, expect, it } from "vitest";
import { evaluate, mergeConstraints } from "@/core/policy";
import { normalizeAllergen } from "@/core/allergens";

describe("allergen normalization", () => {
  it("normalizes English and Hinglish synonyms to canonical keys", () => {
    expect(normalizeAllergen("groundnut")).toBe("peanut");
    expect(normalizeAllergen("mungfali")).toBe("peanut");
    expect(normalizeAllergen("moongphali")).toBe("peanut");
    expect(normalizeAllergen("milk")).toBe("dairy");
    expect(normalizeAllergen("lactose")).toBe("dairy");
    expect(normalizeAllergen("wheat")).toBe("gluten");
    expect(normalizeAllergen("cashew")).toBe("tree_nut");
    expect(normalizeAllergen("tree nut")).toBe("tree_nut");
    expect(normalizeAllergen("soya")).toBe("soy");
    expect(normalizeAllergen("anda")).toBe("egg");
    expect(normalizeAllergen("prawn")).toBe("shellfish");
  });
});

describe("policy.evaluate diet and allergen matrix", () => {
  const jainSafe = {
    id: "D1",
    name: "Jeera Rice",
    vegType: "veg" as const,
    jainFriendly: true,
    allergens: [],
  };
  const vegNotJain = {
    id: "D2",
    name: "Masala Dosa",
    vegType: "veg" as const,
    jainFriendly: false,
    allergens: [],
  };
  const eggDish = {
    id: "D3",
    name: "Egg Biryani",
    vegType: "egg" as const,
    jainFriendly: false,
    allergens: ["egg"],
  };
  const chickenKathiRoll = {
    id: "D4",
    name: "Chicken Kathi Roll",
    vegType: "nonveg" as const,
    jainFriendly: false,
    allergens: ["egg", "gluten"],
  };
  const fishFry = {
    id: "D5",
    name: "Fish Fry",
    vegType: "nonveg" as const,
    jainFriendly: false,
    allergens: [],
  };
  const peanutChutneyUntagged = {
    id: "D6",
    name: "Peanut Chutney",
    vegType: "veg" as const,
    jainFriendly: true,
    allergens: [],
  };
  const bhelPuri = {
    id: "D7",
    name: "Bhel Puri",
    vegType: "veg" as const,
    jainFriendly: false,
    allergens: ["peanut"],
  };

  it("enforces full diet matrix", () => {
    expect(evaluate(jainSafe, { diet: "jain", allergens: [] }).allowed).toBe(true);
    expect(evaluate(vegNotJain, { diet: "jain", allergens: [] }).allowed).toBe(false);
    expect(evaluate(eggDish, { diet: "jain", allergens: [] }).allowed).toBe(false);
    expect(evaluate(chickenKathiRoll, { diet: "jain", allergens: [] }).allowed).toBe(false);

    expect(evaluate(jainSafe, { diet: "veg", allergens: [] }).allowed).toBe(true);
    expect(evaluate(vegNotJain, { diet: "veg", allergens: [] }).allowed).toBe(true);
    expect(evaluate(eggDish, { diet: "veg", allergens: [] }).allowed).toBe(false);
    expect(evaluate(chickenKathiRoll, { diet: "veg", allergens: [] }).allowed).toBe(false);

    expect(evaluate(vegNotJain, { diet: "eggetarian", allergens: [] }).allowed).toBe(true);
    expect(evaluate(eggDish, { diet: "eggetarian", allergens: [] }).allowed).toBe(true);
    expect(evaluate(chickenKathiRoll, { diet: "eggetarian", allergens: [] }).allowed).toBe(false);

    expect(evaluate(chickenKathiRoll, { diet: "nonveg", allergens: [] }).allowed).toBe(true);
  });

  it("blocks hidden egg in nonveg Chicken Kathi Roll", () => {
    const res = evaluate(chickenKathiRoll, { diet: "nonveg", allergens: ["egg"] });
    expect(res.allowed).toBe(false);
    expect(res.reasons).toContain("allergen:egg");
  });

  it("cross-checks Fish Fry for fish allergy even with empty allergens[]", () => {
    const res = evaluate(fishFry, { diet: "nonveg", allergens: ["fish"] });
    expect(res.allowed).toBe(false);
    expect(res.reasons).toContain("allergen:fish");
  });

  it("blocks untagged Peanut Chutney by dish name", () => {
    const res = evaluate(peanutChutneyUntagged, { diet: "veg", allergens: ["moongphali"] });
    expect(res.allowed).toBe(false);
    expect(res.reasons).toContain("allergen:peanut");
  });

  it("does not falsely block Masala Dosa or Bhel Puri as gluten-containing", () => {
    expect(evaluate(vegNotJain, { diet: "veg", allergens: ["gluten"] }).allowed).toBe(true);
    expect(evaluate(bhelPuri, { diet: "veg", allergens: ["gluten"] }).allowed).toBe(true);
    expect(evaluate(bhelPuri, { diet: "veg", allergens: ["peanut"] }).allowed).toBe(false);
  });

  it("fails closed when allergen metadata is missing for allergic users", () => {
    const missing = { ...jainSafe, allergens: null };
    expect(evaluate(missing, { diet: "veg", allergens: ["peanut"] }).allowed).toBe(false);
    expect(evaluate(missing, { diet: "veg", allergens: [] }).allowed).toBe(true);
  });

  it("treats empty allergen list [] as known empty", () => {
    expect(evaluate(jainSafe, { diet: "jain", allergens: ["peanut", "dairy"] }).allowed).toBe(true);
  });

  it("constraints only tighten when merged", () => {
    const merged = mergeConstraints(
      { diet: "veg", allergens: ["peanut"], maxTotalPaise: 30000 },
      { diet: "nonveg", allergens: ["dairy"], maxTotalPaise: 50000 },
    );
    expect(merged.diet).toBe("veg");
    expect(merged.allergens).toEqual(["dairy", "peanut"]);
    expect(merged.maxTotalPaise).toBe(30000);

    const tighter = mergeConstraints(merged, { diet: "jain", maxTotalPaise: 25000 });
    expect(tighter.diet).toBe("jain");
    expect(tighter.maxTotalPaise).toBe(25000);
  });
});
