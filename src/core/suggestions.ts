import { minutesSinceMidnightIST } from "./hours";

export type MealPeriod = "breakfast" | "lunch" | "evening_snacks" | "dinner" | "late_night";

export interface SuggestionChip {
  label: string;
  prompt: string;
  reason: string;
}

export function getMealPeriodIST(utcDate = new Date()): MealPeriod {
  const mins = minutesSinceMidnightIST(utcDate);
  const hour = Math.floor(mins / 60);
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "evening_snacks";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late_night";
}

export function getTimeOfDaySuggestions(utcDate = new Date()): {
  period: MealPeriod;
  suggestions: SuggestionChip[];
} {
  const period = getMealPeriodIST(utcDate);
  switch (period) {
    case "breakfast":
      return {
        period,
        suggestions: [
          { label: "Morning South Indian", prompt: "Suggest a light South Indian breakfast under ₹250", reason: "Breakfast time" },
          { label: "Healthy start", prompt: "Show me a mild healthy dish under ₹300", reason: "Breakfast time" },
        ],
      };
    case "lunch":
      return {
        period,
        suggestions: [
          { label: "Quick lunch under ₹300", prompt: "Suggest a quick lunch under ₹300 arriving in 30 minutes", reason: "Lunchtime" },
          { label: "Mild lunch", prompt: "Suggest a mild lunch dish today", reason: "Lunchtime" },
        ],
      };
    case "evening_snacks":
      return {
        period,
        suggestions: [
          { label: "Evening street food", prompt: "Suggest safe Street Food snacks under ₹250", reason: "Evening snack time" },
          { label: "Sweet treat", prompt: "Show me a safe dessert under ₹150", reason: "Evening snack time" },
        ],
      };
    case "dinner":
      return {
        period,
        suggestions: [
          { label: "Spicy dinner", prompt: "Suggest something spicy for dinner under ₹350", reason: "Dinner time" },
          { label: "Comforting North Indian", prompt: "Suggest a safe North Indian dinner", reason: "Dinner time" },
        ],
      };
    case "late_night":
      return {
        period,
        suggestions: [
          { label: "Late-night bite", prompt: "Suggest a safe dish from an open restaurant right now", reason: "Late night" },
          { label: "Quick spicy snack", prompt: "Suggest something quick and spicy under ₹300", reason: "Late night" },
        ],
      };
  }
}

export function getWeatherSuggestion(params: {
  temperatureC: number;
  weatherCode: number;
}): SuggestionChip | null {
  const { temperatureC, weatherCode } = params;
  // WMO weather codes for drizzle/rain/showers/thunderstorm
  const isRainy =
    (weatherCode >= 51 && weatherCode <= 67) ||
    (weatherCode >= 80 && weatherCode <= 99);

  if (isRainy) {
    return {
      label: `Rainy (${Math.round(temperatureC)}°C) · Spicy bites`,
      prompt: "It is raining — suggest something warm and spicy under ₹350",
      reason: "Rainy weather",
    };
  }
  if (temperatureC >= 32) {
    return {
      label: `Warm (${Math.round(temperatureC)}°C) · Light meal`,
      prompt: "It is warm today — suggest a light healthy meal under ₹350",
      reason: "Warm weather",
    };
  }
  if (temperatureC <= 22) {
    return {
      label: `Cool (${Math.round(temperatureC)}°C) · Comfort food`,
      prompt: "It is cool outside — suggest warm comfort food under ₹350",
      reason: "Cool weather",
    };
  }
  return null;
}

export function mentionsGroupOrder(text: string): boolean {
  return /\b(group|friends|office|team|party|colleagues|share\s+(?:the\s+)?link|split\s+(?:the\s+)?order|order\s+together|everyone)\b/i.test(
    text,
  );
}
