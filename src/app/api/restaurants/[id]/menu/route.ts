import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionOrBearer } from "@/services/auth";
import { getMenu } from "@/services/catalog";
import { errorResponse } from "@/lib/http";

const menuQuerySchema = z.object({
  veg_only: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  max_price: z.coerce.number().min(0).optional(),
  spice_level: z.coerce.number().int().min(0).max(5).optional(),
  max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  exclude_allergens: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined)),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireSessionOrBearer(req);
    const { id } = await context.params;
    const url = new URL(req.url);
    const parsed = menuQuerySchema.parse(Object.fromEntries(url.searchParams.entries()));
    const data = await getMenu(user, id, {
      vegOnly: parsed.veg_only,
      maxPrice: parsed.max_price,
      spiceLevel: parsed.spice_level,
      maxSpiceLevel: parsed.max_spice_level,
      excludeAllergens: parsed.exclude_allergens,
    });
    return NextResponse.json(data);
  } catch (err) {
    return errorResponse(err);
  }
}
