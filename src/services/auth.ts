import crypto from "node:crypto";
import { cookies } from "next/headers";
import { hash, verify } from "@node-rs/argon2";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { apiTokens, profiles, restaurants, sessions, users } from "@/db/schema";
import { cityCentroid } from "@/core/eta";
import type { Diet } from "@/core/types";
import { getEnv } from "@/lib/env";
import { ServiceError } from "./errors";

export const SESSION_COOKIE_NAME = "twiggy_session";

export interface AuthenticatedUser {
  id: string;
  email: string;
  isEval: boolean;
  city: string;
  lat: number;
  lng: number;
  address: string;
  diet: Diet;
  allergens: string[];
  budgetPaise: number | null;
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, {
    algorithm: 2, // Argon2id
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  return verify(passwordHash, password);
}

export async function getCityCentroidFromDb(city: string): Promise<{ lat: number; lng: number }> {
  const db = getDb();
  const rows = await db
    .select({ lat: restaurants.lat, lng: restaurants.lng })
    .from(restaurants)
    .where(eq(restaurants.city, city));

  if (rows.length === 0) {
    throw new ServiceError({
      code: "VALIDATION_ERROR",
      message: `No restaurants found for city "${city}"`,
      status: 400,
      nextStep: "Choose one of: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune.",
    });
  }
  return cityCentroid(rows);
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const db = getDb();
  const token = generateOpaqueToken(32);
  const expiresAt = new Date(Date.now() + getEnv().SESSION_TTL_DAYS * 86_400_000);
  await db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId,
    expiresAt,
  });
  return { token, expiresAt };
}

export async function deleteSession(rawToken: string): Promise<void> {
  const db = getDb();
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(rawToken)));
}

export async function createApiToken(params: {
  userId: string;
  label: string;
  scope?: string;
  ttlDays?: number;
}): Promise<{ token: string; tokenHash: string; expiresAt: Date }> {
  const db = getDb();
  const token = `twg_${generateOpaqueToken(32)}`;
  const tokenHash = hashToken(token);
  const ttlDays = params.ttlDays ?? 90;
  const expiresAt = new Date(Date.now() + ttlDays * 86_400_000);

  await db.insert(apiTokens).values({
    tokenHash,
    userId: params.userId,
    label: params.label.slice(0, 80),
    scope: params.scope ?? "mcp",
    expiresAt,
  });

  return { token, tokenHash, expiresAt };
}

export async function listApiTokens(userId: string) {
  const db = getDb();
  return db
    .select({
      tokenHash: apiTokens.tokenHash,
      label: apiTokens.label,
      scope: apiTokens.scope,
      createdAt: apiTokens.createdAt,
      expiresAt: apiTokens.expiresAt,
      revokedAt: apiTokens.revokedAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId));
}

export async function revokeApiToken(userId: string, tokenHash: string): Promise<void> {
  const db = getDb();
  await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.userId, userId), eq(apiTokens.tokenHash, tokenHash)));
}

async function loadUserWithProfile(userId: string): Promise<AuthenticatedUser | null> {
  const db = getDb();
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      isEval: users.isEval,
      city: profiles.city,
      lat: profiles.lat,
      lng: profiles.lng,
      address: profiles.address,
      diet: profiles.diet,
      allergens: profiles.allergens,
      budgetPaise: profiles.budgetPaise,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);

  return rows[0] ?? null;
}

export async function authenticateBearerToken(
  authHeader: string | null,
): Promise<AuthenticatedUser | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) return null;

  const db = getDb();
  const now = new Date();
  const found = await db
    .select({ userId: apiTokens.userId })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.tokenHash, hashToken(rawToken)),
        isNull(apiTokens.revokedAt),
        gt(apiTokens.expiresAt, now),
      ),
    )
    .limit(1);

  const row = found[0];
  if (!row) return null;
  return loadUserWithProfile(row.userId);
}

export async function getSessionUser(): Promise<AuthenticatedUser | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!raw) return null;

  const db = getDb();
  const found = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashToken(raw)), gt(sessions.expiresAt, new Date())))
    .limit(1);

  const row = found[0];
  if (!row) return null;
  return loadUserWithProfile(row.userId);
}

export async function requireSessionOrBearer(req: Request): Promise<AuthenticatedUser> {
  const bearer = await authenticateBearerToken(req.headers.get("authorization"));
  if (bearer) return bearer;

  const sessionUser = await getSessionUser();
  if (sessionUser) return sessionUser;

  throw new ServiceError({
    code: "UNAUTHORIZED",
    message: "Authentication required",
    status: 401,
    nextStep: "Sign in or send a valid Authorization: Bearer token.",
  });
}

export async function getProfileByUserId(userId: string): Promise<AuthenticatedUser> {
  const user = await loadUserWithProfile(userId);
  if (!user) {
    throw new ServiceError({
      code: "NOT_FOUND",
      message: "User profile not found",
      status: 404,
      nextStep: "Sign in again or create an account.",
    });
  }
  return user;
}
