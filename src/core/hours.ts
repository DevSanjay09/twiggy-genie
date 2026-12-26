export interface ParsedHours {
  startMinutes: number;
  endMinutes: number;
  spansMidnight: boolean;
}

const HOURS_REGEX = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;

function toMinutes(hh: string, mm: string): number {
  const h = Number(hh);
  const m = Number(mm);
  if (h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error(`Invalid time in open_hours: ${hh}:${mm}`);
  }
  return h * 60 + m;
}

export function parseOpenHours(openHours: string): ParsedHours | null {
  const match = HOURS_REGEX.exec(openHours.trim());
  if (!match) return null;
  const [, sh, sm, eh, em] = match;
  if (!sh || !sm || !eh || !em) return null;
  try {
    const startMinutes = toMinutes(sh, sm);
    const endMinutes = toMinutes(eh, em);
    return {
      startMinutes,
      endMinutes,
      spansMidnight: endMinutes < startMinutes,
    };
  } catch {
    return null;
  }
}

export function minutesSinceMidnightIST(utcDate: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(utcDate);

  const hourStr = parts.find((p) => p.type === "hour")?.value ?? "0";
  const minStr = parts.find((p) => p.type === "minute")?.value ?? "0";
  const hour = Number(hourStr) % 24;
  const minute = Number(minStr);
  return hour * 60 + minute;
}

/**
 * Evaluates "HH:MM-HH:MM" in Asia/Kolkata.
 * Handles midnight-spanning windows such as "18:00-02:00":
 * open during [18:00, 24:00) and [00:00, 02:00).
 */
export function isWithinOpenHours(openHours: string, utcDate: Date): boolean {
  const parsed = parseOpenHours(openHours);
  if (!parsed) return false;
  const now = minutesSinceMidnightIST(utcDate);

  if (parsed.startMinutes === parsed.endMinutes) return true;
  if (!parsed.spansMidnight) {
    return now >= parsed.startMinutes && now < parsed.endMinutes;
  }
  return now >= parsed.startMinutes || now < parsed.endMinutes;
}
