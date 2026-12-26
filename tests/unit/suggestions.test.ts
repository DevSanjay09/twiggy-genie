import { describe, expect, it } from "vitest";
import {
  getMealPeriodIST,
  getTimeOfDaySuggestions,
  getWeatherSuggestion,
  mentionsGroupOrder,
} from "@/core/suggestions";

describe("time-of-day, weather, and group-order suggestions", () => {
  it("classifies IST meal periods accurately", () => {
    // UTC + 05:30 = IST
    expect(getMealPeriodIST(new Date("2026-12-26T02:30:00Z"))).toBe("breakfast"); // 08:00 IST
    expect(getMealPeriodIST(new Date("2026-12-26T07:30:00Z"))).toBe("lunch"); // 13:00 IST
    expect(getMealPeriodIST(new Date("2026-12-26T12:00:00Z"))).toBe("evening_snacks"); // 17:30 IST
    expect(getMealPeriodIST(new Date("2026-12-26T15:00:00Z"))).toBe("dinner"); // 20:30 IST
    expect(getMealPeriodIST(new Date("2026-12-26T18:30:00Z"))).toBe("late_night"); // 00:00 IST
    expect(getTimeOfDaySuggestions(new Date("2026-12-26T07:30:00Z")).suggestions.length).toBeGreaterThan(0);
  });

  it("maps weather codes and temperatures to suggestion chips", () => {
    expect(getWeatherSuggestion({ temperatureC: 24, weatherCode: 61 })?.reason).toBe("Rainy weather");
    expect(getWeatherSuggestion({ temperatureC: 35, weatherCode: 0 })?.reason).toBe("Warm weather");
    expect(getWeatherSuggestion({ temperatureC: 19, weatherCode: 1 })?.reason).toBe("Cool weather");
    expect(getWeatherSuggestion({ temperatureC: 26, weatherCode: 1 })).toBeNull();
  });

  it("detects group-order intent words cleanly", () => {
    expect(mentionsGroupOrder("order 10 biryanis for the office")).toBe(true);
    expect(mentionsGroupOrder("ordering with friends tonight")).toBe(true);
    expect(mentionsGroupOrder("create a group order")).toBe(true);
    expect(mentionsGroupOrder("I want a masala dosa")).toBe(false);
  });
});
