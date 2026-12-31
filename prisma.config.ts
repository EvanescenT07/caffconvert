import "dotenv/config";
import { defineConfig } from "prisma/config";

const directDatabaseUrl =
  process.env.PRISMA_DATABASE_URL?.trim() ||
  process.env.POSTGRES_URL?.trim() ||
  process.env.DATABASE_URL?.trim() ||
  process.env.DATABASE_URL_POOLED?.trim() ||
  "";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "bun run src/lib/db/seed.ts",
  },
  datasource: {
    url: directDatabaseUrl,
  },
});
