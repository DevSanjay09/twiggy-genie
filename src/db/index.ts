import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

declare global {
  var __twiggyPgPool: Pool | undefined;
}

function getPool(): Pool {
  if (!globalThis.__twiggyPgPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not configured");
    }
    globalThis.__twiggyPgPool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 20_000,
    });
  }
  return globalThis.__twiggyPgPool;
}

export function getDb() {
  return drizzle(getPool(), { schema });
}

export type DbClient = ReturnType<typeof getDb>;
export type DbTx = Parameters<Parameters<DbClient["transaction"]>[0]>[0];
export type DbOrTx = DbClient | DbTx;
