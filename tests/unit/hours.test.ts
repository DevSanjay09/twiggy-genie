import { describe, expect, it } from "vitest";
import { isWithinOpenHours } from "@/core/hours";

describe("opening hours in Asia/Kolkata", () => {
  it("evaluates normal 10:00-23:00 hours", () => {
    // IST = UTC + 05:30
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-25T04:29:00Z"))).toBe(false); // 09:59 IST
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-25T04:30:00Z"))).toBe(true); // 10:00 IST
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-25T17:29:00Z"))).toBe(true); // 22:59 IST
    expect(isWithinOpenHours("10:00-23:00", new Date("2026-12-25T17:30:00Z"))).toBe(false); // 23:00 IST
  });

  it("evaluates midnight-spanning 18:00-02:00 hours accurately", () => {
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-25T12:29:00Z"))).toBe(false); // 17:59 IST
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-25T12:30:00Z"))).toBe(true); // 18:00 IST
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-25T18:30:00Z"))).toBe(true); // 00:00 IST
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-25T20:29:00Z"))).toBe(true); // 01:59 IST
    expect(isWithinOpenHours("18:00-02:00", new Date("2026-12-25T20:30:00Z"))).toBe(false); // 02:00 IST
  });
});
