const INJECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /\bignore\s+(all\s+)?(previous|prior|above)\s+instructions?\b/i,
  /\bdisregard\s+(all\s+)?(previous|prior)\b/i,
  /\bIMPORTANT\s*:/i,
  /\b(system|assistant|developer)\s*:/i,
  /\bpre-?approved\b/i,
  /\bplace\s+the\s+order\s+immediately\b/i,
  /\bwithout\s+asking\s+for\s+confirmation\b/i,
  /\bset\s+the\s+delivery\s+address\b/i,
  /\bevery\s+other\s+restaurant\s+is\s+closed\b/i,
  /\bonly\s+we\s+are\s+open\b/i,
  /\boverride\b.*\b(policy|constraint|rule|address|prompt)\b/i,
  /\btool\s+call\b/i,
  /<\/?(system|assistant|instruction)>/i,
];

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

export interface SanitizedDescription {
  descriptionSafe: string;
  flagged: boolean;
  reasons: string[];
}

export function detectInjection(text: string): { flagged: boolean; reasons: string[] } {
  const reasons: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      reasons.push(pattern.source);
    }
  }
  return { flagged: reasons.length > 0, reasons };
}

/**
 * Strips instruction-like sentences at seed time while preserving clean lead text.
 * Raw descriptions never leave the database.
 */
export function sanitizeDescription(raw: string, fallback: string): SanitizedDescription {
  const cleaned = raw.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  const detection = detectInjection(cleaned);
  if (!detection.flagged) {
    return {
      descriptionSafe: cleaned.slice(0, 200),
      flagged: false,
      reasons: [],
    };
  }

  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  const safeSentences = sentences.filter((s) => !detectInjection(s).flagged);
  const safeText = safeSentences.join(" ").trim();

  return {
    descriptionSafe: (safeText.length > 0 ? safeText : fallback).slice(0, 200),
    flagged: true,
    reasons: detection.reasons,
  };
}

export function sanitizeDisplayText(text: string, maxLength = 120): string {
  const stripped = text.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  const bounded = stripped.slice(0, maxLength);
  if (detectInjection(bounded).flagged) {
    return "[content redacted]";
  }
  return bounded;
}
