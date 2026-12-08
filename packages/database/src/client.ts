import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { env } from "../env";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { hexlodePool: Pool | undefined };

export const pool = globalForDb.hexlodePool ?? new Pool({ connectionString: env.DATABASE_URL });

if (env.NODE_ENV !== "production") {
  globalForDb.hexlodePool = pool;
}

/** Query builder for application code. */
export const db = drizzle(pool, { casing: "snake_case" });

/** The same pool with the schema attached, for relational queries and the Better Auth adapter. */
export const relationalDb = drizzle(pool, { casing: "snake_case", schema });

export type Database = typeof db;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
