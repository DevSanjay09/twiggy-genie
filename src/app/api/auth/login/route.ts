import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { SESSION_COOKIE_NAME, createSession, verifyPassword } from "@/services/auth";
import { ServiceError } from "@/services/errors";
import { errorResponse } from "@/lib/http";

const loginSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  try {
    const body = loginSchema.parse(await req.json());
    const db = getDb();
    const email = body.email.trim().toLowerCase();

    const [user] = await db
      .select({ id: users.id, email: users.email, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user || !(await verifyPassword(user.passwordHash, body.password))) {
      throw new ServiceError({
        code: "UNAUTHORIZED",
        message: "Invalid email or password.",
        status: 401,
        nextStep: "Check your credentials and try again.",
      });
    }

    const session = await createSession(user.id);
    const res = NextResponse.json({ user: { id: user.id, email: user.email } });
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
