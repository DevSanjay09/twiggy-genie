import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { rateLimits } from "@/db/schema";
import { ServiceError } from "./errors";

export async function checkRateLimit(params: {
  key: string;
  limit: number;
  windowSeconds: number;
}): Promise<void> {
  const db = getDb();
  const windowMs = params.windowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);

  const rows = await db
    .insert(rateLimits)
    .values({ key: params.key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });

  const current = rows[0]?.count ?? 1;
  if (current > params.limit) {
    throw new ServiceError({
      code: "RATE_LIMITED",
      message: `Rate limit exceeded (${params.limit} per ${params.windowSeconds}s)`,
      status: 429,
      nextStep: "Wait for the current window to reset and try again.",
    });
  }
}
