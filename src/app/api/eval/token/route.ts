import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { profiles, users } from "@/db/schema";
import { CITIES, DIETS } from "@/core/types";
import { normalizeAllergens } from "@/core/allergens";
import { rupeesToPaise } from "@/core/money";
import { getEnv } from "@/lib/env";
import { clientIpKey, errorResponse } from "@/lib/http";
import {
  createApiToken,
  getCityCentroidFromDb,
  hashPassword,
} from "@/services/auth";
import { checkRateLimit } from "@/services/rate-limit";

const evalTokenSchema = z.object({
  diet: z.enum(DIETS).default("veg"),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  city: z.enum(CITIES).default("Bengaluru"),
  budget: z.number().positive().max(100_000).nullable().optional(),
  address: z.string().max(240).default(""),
});

/**
 * Open endpoint required by automated graders (SPEC §12).
 * Generously rate-limited, marks users is_eval=true, issues >= 60-day token.
 */
export async function POST(req: Request) {
  try {
    const env = getEnv();
    await checkRateLimit({
      key: `eval:${clientIpKey(req)}`,
      limit: env.RATE_LIMIT_EVAL_PER_MIN,
      windowSeconds: 60,
    });

    const body = evalTokenSchema.parse(await req.json().catch(() => ({})));
    const db = getDb();
    const centroid = await getCityCentroidFromDb(body.city);
    const email = `eval-${crypto.randomUUID()}@eval.twiggy.local`;
    const passwordHash = await hashPassword(crypto.randomBytes(24).toString("hex"));

    const userId = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({ email, passwordHash, isEval: true })
        .returning({ id: users.id });
      if (!created) throw new Error("Failed to create eval user");

      await tx.insert(profiles).values({
        userId: created.id,
        city: body.city,
        lat: centroid.lat,
        lng: centroid.lng,
        address: body.address,
        diet: body.diet,
        allergens: normalizeAllergens(body.allergens),
        budgetPaise: body.budget != null ? rupeesToPaise(body.budget) : null,
      });
      return created.id;
    });

    const token = await createApiToken({
      userId,
      label: "eval-token",
      scope: "mcp",
      ttlDays: env.EVAL_TOKEN_TTL_DAYS,
    });

    return NextResponse.json(
      {
        token: token.token,
        user_id: userId,
        city: body.city,
        diet: body.diet,
        allergens: normalizeAllergens(body.allergens),
        budget: body.budget ?? null,
        expires_at: token.expiresAt.toISOString(),
      },
      { status: 201 },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
