import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionOrBearer } from "@/services/auth";
import { searchRestaurants } from "@/services/catalog";
import { errorResponse } from "@/lib/http";

const querySchema = z.object({
  query: z.string().max(120).optional(),
  cuisine: z.string().max(60).optional(),
  veg_only: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  min_price: z.coerce.number().min(0).optional(),
  max_price: z.coerce.number().min(0).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_minutes: z.coerce.number().int().positive().max(240).optional(),
  spice_level: z.coerce.number().int().min(0).max(5).optional(),
  max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  exclude_allergens: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined)),
  limit: z.coerce.number().int().min(1).max(25).optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireSessionOrBearer(req);
    const url = new URL(req.url);
    const parsed = querySchema.parse(Object.fromEntries(url.searchParams.entries()));
    const data = await searchRestaurants(user, {
      query: parsed.query,
      cuisine: parsed.cuisine,
      vegOnly: parsed.veg_only,
      minPrice: parsed.min_price,
      maxPrice: parsed.max_price,
      minRating: parsed.min_rating,
      maxEtaMinutes: parsed.max_eta_minutes,
      spiceLevel: parsed.spice_level,
      maxSpiceLevel: parsed.max_spice_level,
      excludeAllergens: parsed.exclude_allergens,
      limit: parsed.limit,
    });
    return NextResponse.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}
