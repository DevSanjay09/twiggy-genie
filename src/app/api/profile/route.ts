import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { profiles } from "@/db/schema";
import { CITIES, DIETS } from "@/core/types";
import { normalizeAllergens } from "@/core/allergens";
import { paiseToRupees, rupeesToPaise } from "@/core/money";
import { getCityCentroidFromDb, requireSessionOrBearer } from "@/services/auth";
import { errorResponse } from "@/lib/http";

const updateProfileSchema = z.object({
  city: z.enum(CITIES).optional(),
  address: z.string().max(240).optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  budget: z.number().positive().max(100_000).nullable().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    return NextResponse.json({
      id: user.id,
      email: user.email,
      city: user.city,
      lat: user.lat,
      lng: user.lng,
      address: user.address,
      diet: user.diet,
      allergens: user.allergens,
      budget_rupees: user.budgetPaise !== null ? paiseToRupees(user.budgetPaise) : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const body = updateProfileSchema.parse(await req.json());
    const db = getDb();

    const updates: Partial<typeof profiles.$inferInsert> = {};
    if (body.city !== undefined && body.city !== user.city) {
      const centroid = await getCityCentroidFromDb(body.city);
      updates.city = body.city;
      updates.lat = centroid.lat;
      updates.lng = centroid.lng;
    }
    if (body.address !== undefined) updates.address = body.address.trim();
    if (body.diet !== undefined) updates.diet = body.diet;
    if (body.allergens !== undefined) updates.allergens = normalizeAllergens(body.allergens);
    if (body.budget !== undefined) {
      updates.budgetPaise = body.budget === null ? null : rupeesToPaise(body.budget);
    }

    if (Object.keys(updates).length > 0) {
      await db.update(profiles).set(updates).where(eq(profiles.userId, user.id));
    }

    const [updated] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, user.id))
      .limit(1);

    return NextResponse.json({
      id: user.id,
      email: user.email,
      city: updated?.city ?? user.city,
      lat: updated?.lat ?? user.lat,
      lng: updated?.lng ?? user.lng,
      address: updated?.address ?? user.address,
      diet: updated?.diet ?? user.diet,
      allergens: updated?.allergens ?? user.allergens,
      budget_rupees: updated?.budgetPaise !== null && updated?.budgetPaise !== undefined
        ? paiseToRupees(updated.budgetPaise)
        : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
