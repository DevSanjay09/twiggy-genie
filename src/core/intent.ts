import { normalizeAllergen, normalizeAllergens } from "./allergens";
import type { Diet } from "./types";
import { rupeesToPaise } from "./money";

export interface ParsedIntent {
  diet?: Diet;
  allergens: string[];
  maxTotalPaise?: number;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
}

const BUDGET_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:under|below|within|upto|up\s+to|max|maximum|budget(?:\s+of)?|less\s+than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})\b/i,
  /(?:₹|rs\.?|inr)\s*(\d{2,5})\s*(?:ke\s+andar|tak|or\s+less|max)\b/i,
  /\b(\d{2,5})\s*(?:rupees?|rs\.?|inr)?\s*(?:ke\s+andar|se\s+kam|tak)\b/i,
];

const ETA_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:in|within|under|arrives?\s+in|delivered\s+in|max)\s*(\d{1,3})\s*(?:min|mins|minutes?)\b/i,
  /\b(\d{1,3})\s*(?:min|mins|minutes?)\s*(?:mein|me|ke\s+andar|or\s+less)\b/i,
];

const ALLERGEN_EXCLUSION_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:no|without|avoid|free\s+of|allergic\s+to|allergy\s+to)\s+([a-z]+(?:\s+nuts?)?)\b/gi,
  /\b([a-z]+(?:\s+nuts?)?)\s*[- ]?(?:free|nahi|nahin|mat|bina)\b/gi,
];

const KNOWN_ALLERGEN_WORDS = new Set([
  "dairy",
  "milk",
  "lactose",
  "gluten",
  "wheat",
  "soy",
  "soya",
  "tofu",
  "peanut",
  "peanuts",
  "groundnut",
  "groundnuts",
  "moongphali",
  "mungfali",
  "tree nut",
  "tree nuts",
  "cashew",
  "cashews",
  "almond",
  "almonds",
  "walnut",
  "pistachio",
  "nut",
  "nuts",
  "egg",
  "eggs",
  "anda",
  "shellfish",
  "prawn",
  "prawns",
  "shrimp",
  "crab",
  "lobster",
  "fish",
]);

/**
 * Deterministic extractor for hard limits in English and Hinglish.
 * Output is injected in code, overriding whatever the language model picks.
 */
export function parseUserIntent(message: string): ParsedIntent {
  const lower = message.toLowerCase();
  let diet: Diet | undefined;

  if (/\bjain\b/.test(lower)) {
    diet = "jain";
  } else if (
    /\b(vegetarian|pure\s+veg|veg\s+only|shakahari|i\s+am\s+veg)\b/.test(lower) &&
    !/\bnon[- ]?veg\b/.test(lower)
  ) {
    diet = "veg";
  } else if (/\beggetarian\b/.test(lower)) {
    diet = "eggetarian";
  }

  let maxTotalPaise: number | undefined;
  for (const pattern of BUDGET_PATTERNS) {
    const m = pattern.exec(message);
    if (m?.[1]) {
      const value = Number(m[1]);
      if (Number.isFinite(value) && value > 0) {
        maxTotalPaise =
          maxTotalPaise === undefined
            ? rupeesToPaise(value)
            : Math.min(maxTotalPaise, rupeesToPaise(value));
      }
    }
  }

  let maxEtaMinutes: number | undefined;
  for (const pattern of ETA_PATTERNS) {
    const m = pattern.exec(message);
    if (m?.[1]) {
      const value = Number(m[1]);
      if (Number.isFinite(value) && value > 0 && value <= 240) {
        maxEtaMinutes = maxEtaMinutes === undefined ? value : Math.min(maxEtaMinutes, value);
      }
    }
  }

  const foundAllergens: string[] = [];
  for (const pattern of ALLERGEN_EXCLUSION_PATTERNS) {
    pattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(message)) !== null) {
      const candidate = (m[1] ?? "").trim().toLowerCase().replace(/\s+/g, " ");
      if (KNOWN_ALLERGEN_WORDS.has(candidate)) {
        foundAllergens.push(normalizeAllergen(candidate));
      }
    }
  }

  // Handle "bina peanut" / "bina dairy" style Hinglish prefix
  const binaRegex = /\bbina\s+([a-z]+(?:\s+nuts?)?)\b/gi;
  let bm: RegExpExecArray | null;
  while ((bm = binaRegex.exec(message)) !== null) {
    const candidate = (bm[1] ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    if (KNOWN_ALLERGEN_WORDS.has(candidate)) {
      foundAllergens.push(normalizeAllergen(candidate));
    }
  }

  let minSpiceLevel: number | undefined;
  let maxSpiceLevel: number | undefined;
  if (/\b(very\s+spicy|extra\s+spicy|bahut\s+teekha)\b/.test(lower)) {
    minSpiceLevel = 4;
  } else if (/\b(spicy|teekha|tikha|hot)\b/.test(lower) && !/\b(not|less|no|kam)\s+(spicy|teekha|tikha)\b/.test(lower)) {
    minSpiceLevel = 3;
  } else if (/\b(mild|light|less\s+spicy|not\s+spicy|kam\s+teekha|halka)\b/.test(lower)) {
    maxSpiceLevel = 2;
  }

  return {
    diet,
    allergens: normalizeAllergens(foundAllergens),
    maxTotalPaise,
    maxEtaMinutes,
    minSpiceLevel,
    maxSpiceLevel,
  };
}
