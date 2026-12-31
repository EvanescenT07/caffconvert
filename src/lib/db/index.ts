import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";

export type DbClient = PostgresJsDatabase<typeof schema>;

interface GlobalDbCache {
  sqlClient?: postgres.Sql;
  drizzleDb?: DbClient;
}

const globalForDb = globalThis as typeof globalThis & { __caffconvertDb?: GlobalDbCache };

export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL;
  return typeof url === "string" && url.trim().length > 0;
}

export function getDb(): DbClient {
  if (!isDatabaseConfigured()) {
    throw new AppError("CONFIG_MISSING", 500, "DATABASE_URL is not configured.");
  }

  if (!globalForDb.__caffconvertDb) {
    globalForDb.__caffconvertDb = {};
  }

  if (!globalForDb.__caffconvertDb.drizzleDb) {
    const connectionString = process.env.DATABASE_URL!.trim();
    // Disable prepared statements for compatibility with serverless Postgres transaction poolers.
    const sqlClient = postgres(connectionString, {
      prepare: false,
      max: 5,
      idle_timeout: 20,
      connect_timeout: 10,
    });
    globalForDb.__caffconvertDb.sqlClient = sqlClient;
    globalForDb.__caffconvertDb.drizzleDb = drizzle(sqlClient, { schema });
  }

  return globalForDb.__caffconvertDb.drizzleDb;
}

export async function checkDbConnection(): Promise<"connected" | "unavailable" | "unconfigured"> {
  if (!isDatabaseConfigured()) {
    return "unconfigured";
  }

  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
    return "connected";
  } catch (error) {
    logger.warn("Database health check failed", undefined, error);
    return "unavailable";
  }
}
