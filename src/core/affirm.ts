const UNAMBIGUOUS_YES = new Set([
  "yes",
  "yes please",
  "y",
  "yeah",
  "yep",
  "yup",
  "confirm",
  "confirm order",
  "confirm it",
  "confirmed",
  "place it",
  "place order",
  "place the order",
  "go ahead",
  "proceed",
  "ok",
  "ok confirm",
  "okay",
  "okay confirm",
  "sure",
  "haan",
  "haan please",
  "han",
  "ha",
  "haan ji",
  "haanji",
  "ji haan",
  "haan kar do",
  "han kar do",
  "kar do",
  "kardo",
  "theek hai",
  "thik hai",
  "done",
]);

const UNAMBIGUOUS_CANCEL = new Set([
  "no",
  "n",
  "nope",
  "cancel",
  "cancel it",
  "never mind",
  "nevermind",
  "stop",
  "nahi",
  "nahin",
  "mat karo",
  "rehne do",
  "rhne do",
]);

const DISQUALIFIERS = /\b(but|however|except|also|and|change|swap|make|add|remove|nahi|nahin|not|wait|ruko|lekin|par|magar)\b/i;

function normalizePhrase(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Only returns true when the ENTIRE message is an unambiguous confirmation.
 * "yes but make it two", "haan nahi", and anything conditional return false.
 */
export function isUnambiguousYes(text: string): boolean {
  const normalized = normalizePhrase(text);
  if (normalized.length === 0) return false;
  if (DISQUALIFIERS.test(normalized)) return false;
  return UNAMBIGUOUS_YES.has(normalized);
}

export function isUnambiguousCancel(text: string): boolean {
  const normalized = normalizePhrase(text);
  if (normalized.length === 0) return false;
  return UNAMBIGUOUS_CANCEL.has(normalized);
}

/**
 * For high-value (> ₹2,000) or over-budget orders, a second explicit yes must
 * name the rupee amount (digits matching totalRupees) or clearly accept the override.
 */
export function confirmsAmountExplicitly(text: string, totalRupees: number): boolean {
  const digits = text.replace(/[,₹\s]/g, "");
  const expected = String(Math.round(totalRupees));
  if (!digits.includes(expected)) return false;
  if (/\b(no|not|nahi|nahin|cancel|don'?t|mat)\b/i.test(text)) return false;
  return /\b(yes|confirm|approve|accept|go ahead|place|proceed|haan|han|kar do|kardo|ok|okay)\b/i.test(
    text,
  );
}
