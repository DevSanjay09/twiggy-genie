import { describe, expect, it } from "vitest";
import { cartEtaMinutes, cityCentroid, estimateEtaMinutes, haversineKm } from "@/core/eta";
import { deriveOrderState } from "@/core/lifecycle";

describe("eta helpers", () => {
  it("computes haversine distance and ETA at 20 km/h", () => {
    const a = { lat: 12.96801, lng: 77.5871 };
    const b = { lat: 13.04221, lng: 77.61355 };
    const km = haversineKm(a, b);
    expect(km).toBeGreaterThan(8);
    expect(km).toBeLessThan(9.5);
    const eta = estimateEtaMinutes(10, a, b, 20);
    expect(eta).toBe(Math.ceil(10 + (km / 20) * 60));
  });

  it("uses longest prep time for multi-item cart ETA", () => {
    const p = { lat: 12.97, lng: 77.59 };
    expect(cartEtaMinutes([10, 25, 15], p, p, 20)).toBe(25);
    expect(cityCentroid([{ lat: 10, lng: 20 }, { lat: 20, lng: 40 }])).toEqual({ lat: 15, lng: 30 });
  });
});

describe("order lifecycle", () => {
  const placedAt = new Date("2026-12-25T10:00:00Z");

  it("progresses deterministically through all stages", () => {
    const eta = 30;
    const sim = 10; // 30 simulated min = 3 real min (180s)
    expect(deriveOrderState({ placedAt, cancelledAt: null, etaMinutes: eta, simSpeed: sim, now: new Date(placedAt.getTime()) }).status).toBe("PLACED");
    expect(deriveOrderState({ placedAt, cancelledAt: null, etaMinutes: eta, simSpeed: sim, now: new Date(placedAt.getTime()) }).canCancel).toBe(true);

    const accepted = deriveOrderState({ placedAt, cancelledAt: null, etaMinutes: eta, simSpeed: sim, now: new Date(placedAt.getTime() + 20_000) });
    expect(accepted.status).toBe("ACCEPTED");
    expect(accepted.canCancel).toBe(true);

    const preparing = deriveOrderState({ placedAt, cancelledAt: null, etaMinutes: eta, simSpeed: sim, now: new Date(placedAt.getTime() + 60_000) });
    expect(preparing.status).toBe("PREPARING");
    expect(preparing.canCancel).toBe(false);

    const ofd = deriveOrderState({ placedAt, cancelledAt: null, etaMinutes: eta, simSpeed: sim, now: new Date(placedAt.getTime() + 120_000) });
    expect(ofd.status).toBe("OUT_FOR_DELIVERY");
    expect(ofd.canCancel).toBe(false);

    const done = deriveOrderState({ placedAt, cancelledAt: null, etaMinutes: eta, simSpeed: sim, now: new Date(placedAt.getTime() + 200_000) });
    expect(done.status).toBe("DELIVERED");
    expect(done.minutesLeft).toBe(0);
  });

  it("keeps CANCELLED terminal", () => {
    const state = deriveOrderState({
      placedAt,
      cancelledAt: new Date(placedAt.getTime() + 5_000),
      etaMinutes: 30,
      simSpeed: 10,
      now: new Date(placedAt.getTime() + 500_000),
    });
    expect(state.status).toBe("CANCELLED");
    expect(state.canCancel).toBe(false);
    expect(state.minutesLeft).toBe(0);
  });
});
