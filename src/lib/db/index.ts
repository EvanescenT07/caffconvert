import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";

export { Prisma };
export type DbClient = PrismaClient;
export type DbTransaction = Prisma.TransactionClient;

interface GlobalPrismaCache {
  client?: PrismaClient;
}

const globalForPrisma = globalThis as typeof globalThis & {
  __caffconvertPrisma?: GlobalPrismaCache;
};

export function resolveRuntimeDatabaseUrl(): string | null {
  const candidates = [
    process.env.DATABASE_URL_POOLED,
    process.env.PRISMA_DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.DATABASE_URL,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

export function isDatabaseConfigured(): boolean {
  return resolveRuntimeDatabaseUrl() !== null;
}

export function getDb(): DbClient {
  const connectionString = resolveRuntimeDatabaseUrl();
  if (!connectionString) {
    throw new AppError("CONFIG_MISSING", 500, "Prisma Postgres connection URL is not configured.");
  }

  if (!globalForPrisma.__caffconvertPrisma) {
    globalForPrisma.__caffconvertPrisma = {};
  }

  if (!globalForPrisma.__caffconvertPrisma.client) {
    const adapter = new PrismaPg({
      connectionString,
      max: 5,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
    });
    globalForPrisma.__caffconvertPrisma.client = new PrismaClient({ adapter });
  }

  return globalForPrisma.__caffconvertPrisma.client;
}

export async function checkDbConnection(): Promise<"connected" | "unavailable" | "unconfigured"> {
  if (!isDatabaseConfigured()) {
    return "unconfigured";
  }

  try {
    const db = getDb();
    await db.$queryRaw`SELECT 1`;
    return "connected";
  } catch (error) {
    logger.warn("Database health check failed", undefined, error);
    return "unavailable";
  }
}
