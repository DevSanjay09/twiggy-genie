export const CANONICAL_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
  "fish",
] as const;

export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

const SYNONYM_MAP: Record<string, CanonicalAllergen> = {
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  butter: "dairy",
  ghee: "dairy",
  curd: "dairy",
  dahi: "dairy",
  cream: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  maida: "gluten",
  barley: "gluten",
  rye: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  tofu: "soy",
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  moongphali: "peanut",
  mungfali: "peanut",
  singdana: "peanut",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  kaju: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  badam: "tree_nut",
  walnut: "tree_nut",
  pistachio: "tree_nut",
  pista: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  egg: "egg",
  eggs: "egg",
  anda: "egg",
  ande: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  jhinga: "shellfish",
  fish: "fish",
  machli: "fish",
  salmon: "fish",
  surmai: "fish",
  pomfret: "fish",
  rohu: "fish",
  hilsa: "fish",
};

/**
 * Intentionally avoids broad terms like "dosa" or "puri" because Masala Dosa,
 * Mysore Masala Dosa, and Bhel Puri are legitimately gluten-free in v1 data.
 */
const NAME_CROSSCHECK_PATTERNS: Record<CanonicalAllergen, RegExp> = {
  peanut: /\b(peanut|peanuts|groundnut|moongphali|mungfali)\b/i,
  tree_nut: /\b(cashew|kaju|almond|badam|walnut|pistachio|pista|hazelnut)\b/i,
  dairy: /\b(milk|cheese|paneer|butter|ghee|cream|curd|dahi|lassi|rabri|kulfi|malai|raita)\b/i,
  gluten: /\b(wheat|maida|roti|naan|paratha|kulcha|bhatura|noodles|pasta|bread|cookie|brownie|cake|pastry|pani\s+puri)\b/i,
  soy: /\b(soy|soya|tofu|edamame|miso)\b/i,
  egg: /\b(egg|eggs|anda|omelette|omlette)\b/i,
  shellfish: /\b(prawn|prawns|shrimp|crab|lobster|clam|mussel|oyster|jhinga)\b/i,
  fish: /\b(fish|salmon|tuna|cod|surmai|pomfret|rohu|hilsa|machli|anchovy)\b/i,
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return SYNONYM_MAP[cleaned] ?? cleaned;
}

export function normalizeAllergens(values: string[]): string[] {
  const out = new Set<string>();
  for (const v of values) {
    const n = normalizeAllergen(v);
    if (n.length > 0) out.add(n);
  }
  return Array.from(out).sort();
}

export function detectAllergensInName(dishName: string): CanonicalAllergen[] {
  const hits: CanonicalAllergen[] = [];
  for (const allergen of CANONICAL_ALLERGENS) {
    if (NAME_CROSSCHECK_PATTERNS[allergen].test(dishName)) {
      hits.push(allergen);
    }
  }
  return hits;
}
