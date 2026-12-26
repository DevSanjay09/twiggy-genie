import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { profiles, users } from "@/db/schema";
import { CITIES, DIETS } from "@/core/types";
import { normalizeAllergens } from "@/core/allergens";
import { rupeesToPaise } from "@/core/money";
import {
  SESSION_COOKIE_NAME,
  createSession,
  getCityCentroidFromDb,
  hashPassword,
} from "@/services/auth";
import { ServiceError } from "@/services/errors";
import { errorResponse } from "@/lib/http";

const signupSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8).max(128),
  city: z.enum(CITIES).default("Bengaluru"),
  diet: z.enum(DIETS).default("veg"),
  allergens: z.array(z.string().max(40)).max(20).default([]),
  budget: z.number().positive().max(100_000).optional(),
  address: z.string().max(240).default(""),
});

export async function POST(req: Request) {
  try {
    const body = signupSchema.parse(await req.json());
    const db = getDb();
    const email = body.email.trim().toLowerCase();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing[0]) {
      throw new ServiceError({
        code: "CONFLICT",
        message: "An account with this email already exists.",
        status: 409,
        nextStep: "Sign in instead or use a different email address.",
      });
    }

    const centroid = await getCityCentroidFromDb(body.city);
    const passwordHash = await hashPassword(body.password);

    const user = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({ email, passwordHash, isEval: false })
        .returning({ id: users.id, email: users.email });
      if (!created) throw new Error("Failed to create user");

      await tx.insert(profiles).values({
        userId: created.id,
        city: body.city,
        lat: centroid.lat,
        lng: centroid.lng,
        address: body.address.trim(),
        diet: body.diet,
        allergens: normalizeAllergens(body.allergens),
        budgetPaise: body.budget !== undefined ? rupeesToPaise(body.budget) : null,
      });
      return created;
    });

    const session = await createSession(user.id);
    const res = NextResponse.json({ user: { id: user.id, email: user.email } }, { status: 201 });
    res.cookies.set(SESSION_COOKIE_NAME, session.token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      expires: session.expiresAt,
    });
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}
