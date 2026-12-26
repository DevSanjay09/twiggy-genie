import { describe, expect, it } from "vitest";
import { matchesSearchQuery } from "@/services/catalog";

describe("search query matching", () => {
  it("ignores generic meal filler words", () => {
    expect(matchesSearchQuery("Masala Dosa", "lunch")).toBe(true);
    expect(matchesSearchQuery("Royal Darbar 61", "dishes lunches")).toBe(true);
    expect(matchesSearchQuery("Idli Sambar", "available food now")).toBe(true);
  });

  it("matches space-collapsed dish names", () => {
    expect(matchesSearchQuery("Pani Puri (Regular)", "panipuri")).toBe(true);
    expect(matchesSearchQuery("Bhel Puri", "bhelpuri")).toBe(true);
  });

  it("tolerates single-character STT typos on restaurant names", () => {
    expect(matchesSearchQuery("Royal Darbar 61", "Royal Durbar")).toBe(true);
    expect(matchesSearchQuery("Hyderabadi Chicken Biryani", "chicken biriyani")).toBe(true);
  });

  it("does not match unrelated names", () => {
    expect(matchesSearchQuery("Masala Dosa", "coke")).toBe(false);
    expect(matchesSearchQuery("Idli Sambar", "prawn curry")).toBe(false);
  });
});
