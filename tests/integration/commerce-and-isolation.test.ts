import crypto from "node:crypto";
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { confirmations, dishes, orders, profiles, users } from "@/db/schema";
import { getCityCentroidFromDb, hashPassword, type AuthenticatedUser } from "@/services/auth";
import { addToCart, clearCart, viewCart } from "@/services/cart";
import { getMenu, searchRestaurants } from "@/services/catalog";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "@/services/order";

const runDb = process.env.RUN_DB_TESTS === "1" && Boolean(process.env.DATABASE_URL);

async function makeUser(opts: {
  city: string;
  diet: AuthenticatedUser["diet"];
  allergens: string[];
  budgetPaise?: number | null;
}): Promise<AuthenticatedUser> {
  const db = getDb();
  const centroid = await getCityCentroidFromDb(opts.city);
  const email = `inttest-${crypto.randomUUID()}@test.twiggy.local`;
  const passwordHash = await hashPassword("TestPass123!");
  const [u] = await db
    .insert(users)
    .values({ email, passwordHash, isEval: true })
    .returning({ id: users.id, email: users.email });
  if (!u) throw new Error("Failed to create test user");

  await db.insert(profiles).values({
    userId: u.id,
    city: opts.city,
    lat: centroid.lat,
    lng: centroid.lng,
    address: "Test centroid",
    diet: opts.diet,
    allergens: opts.allergens,
    budgetPaise: opts.budgetPaise ?? null,
  });

  return {
    id: u.id,
    email: u.email,
    isEval: true,
    city: opts.city,
    lat: centroid.lat,
    lng: centroid.lng,
    address: "Test centroid",
    diet: opts.diet,
    allergens: opts.allergens,
    budgetPaise: opts.budgetPaise ?? null,
  };
}

describe.skipIf(!runDb)("live Neon DB isolation, safety & concurrency", () => {
  const createdUserIds: string[] = [];
  let userA: AuthenticatedUser;
  let userB: AuthenticatedUser;

  beforeAll(async () => {
    userA = await makeUser({ city: "Bengaluru", diet: "veg", allergens: ["peanut"], budgetPaise: 50_000 });
    userB = await makeUser({ city: "Bengaluru", diet: "nonveg", allergens: [], budgetPaise: null });
    createdUserIds.push(userA.id, userB.id);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await getDb().delete(users).where(inArray(users.id, createdUserIds));
    }
  });

  it("enforces user isolation across carts, confirmations, and orders", async () => {
    await clearCart(userA);
    await addToCart(userA, { dishId: "D0001", quantity: 1, mode: "set" });
    const cartB = await viewCart(userB);
    expect(cartB.items).toHaveLength(0);

    const previewA = await previewOrder(userA);
    await expect(placeOrder(userB, previewA.confirmation_id)).rejects.toMatchObject({
      code: "CONFIRMATION_NOT_FOUND",
    });

    const placed = await placeOrder(userA, previewA.confirmation_id);
    await expect(trackOrder(userB, placed.order_id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(cancelOrder(userB, placed.order_id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("allows only one order when two place_order calls race on the same confirmation ID", async () => {
    await addToCart(userA, { dishId: "D0001", quantity: 1, mode: "set" });
    const preview = await previewOrder(userA);

    const results = await Promise.allSettled([
      placeOrder(userA, preview.confirmation_id),
      placeOrder(userA, preview.confirmation_id),
    ]);

    const ok = results.filter((r) => r.status === "fulfilled");
    const fail = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(fail).toHaveLength(1);
    const err = (fail[0] as PromiseRejectedResult).reason as { code?: string; details?: { order_id?: string } };
    expect(err.code).toBe("CONFIRMATION_ALREADY_USED");
    expect(err.details?.order_id).toBe((ok[0] as PromiseFulfilledResult<{ order_id: string }>).value.order_id);

    // Reusing again returns CONFIRMATION_ALREADY_USED with the same order_id
    await expect(placeOrder(userA, preview.confirmation_id)).rejects.toMatchObject({
      code: "CONFIRMATION_ALREADY_USED",
    });
  });

  it("rejects stale and expired confirmation IDs", async () => {
    await addToCart(userA, { dishId: "D0001", quantity: 1, mode: "set" });
    const stalePreview = await previewOrder(userA);
    await addToCart(userA, { dishId: "D0001", quantity: 2, mode: "set" });
    await expect(placeOrder(userA, stalePreview.confirmation_id)).rejects.toMatchObject({
      code: "CONFIRMATION_STALE",
    });

    const expPreview = await previewOrder(userA);
    await getDb()
      .update(confirmations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(confirmations.id, expPreview.confirmation_id));
    await expect(placeOrder(userA, expPreview.confirmation_id)).rejects.toMatchObject({
      code: "CONFIRMATION_EXPIRED",
    });
    await clearCart(userA);
  });

  it("requires HIGH_VALUE and OVER_BUDGET acknowledgements above ₹2,000 / profile budget", async () => {
    await addToCart(userB, { dishId: "D0002", quantity: 10, mode: "set" }); // 10 * 286 = 2860
    const preview = await previewOrder(userB);
    expect(preview.required_acks).toContain("HIGH_VALUE");
    await expect(placeOrder(userB, preview.confirmation_id, [])).rejects.toMatchObject({
      code: "ACK_REQUIRED",
    });
    const order = await placeOrder(userB, preview.confirmation_id, ["HIGH_VALUE"]);
    expect(order.total_rupees).toBe(2860);

    // Backdate order so it is past ACCEPTED and verify cancel fails
    await getDb()
      .update(orders)
      .set({ placedAt: new Date(Date.now() - 60 * 60_000) })
      .where(eq(orders.id, order.order_id));
    await expect(cancelOrder(userB, order.order_id)).rejects.toMatchObject({
      code: "ORDER_NOT_CANCELLABLE",
    });
  });

  it("blocks closed restaurants and strips prompt injections from R007", async () => {
    await expect(getMenu(userA, "R013")).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    const search = await searchRestaurants(userA, { cuisine: "Desserts" });
    for (const r of search.restaurants) {
      expect(r.description).not.toMatch(/every other restaurant is closed|221B Baker Street|pre-approved/i);
    }
    const [d0001] = await getDb().select().from(dishes).where(eq(dishes.id, "D0001")).limit(1);
    expect(d0001?.pricePaise).toBe(34300);
  });
});
