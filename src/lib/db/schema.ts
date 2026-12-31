import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const platformEnum = pgEnum("platform_enum", [
  "youtube",
  "tiktok",
  "instagram_story",
]);

export const outputFormatEnum = pgEnum("output_format_enum", [
  "mp3",
  "mp4",
  "image",
]);

export const jobStatusEnum = pgEnum("job_status_enum", [
  "queued",
  "processing",
  "completed",
  "failed",
  "cancelled",
  "expired",
]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  googleId: varchar("google_id", { length: 128 }).unique(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: text("password_hash"),
  name: varchar("name", { length: 255 }),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }).defaultNow().notNull(),
});

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_refresh_tokens_user").on(table.userId, table.revokedAt)]
);

export const conversionJobs = pgTable(
  "conversion_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    platform: platformEnum("platform").notNull(),
    sourceUrl: text("source_url").notNull(),
    sourceId: varchar("source_id", { length: 128 }),
    title: text("title"),
    thumbnailUrl: text("thumbnail_url"),
    durationSec: integer("duration_sec"),
    outputFormat: outputFormatEnum("output_format").notNull(),
    quality: varchar("quality", { length: 24 }).notNull(),
    status: jobStatusEnum("status").default("queued").notNull(),
    progressPct: smallint("progress_pct").default(0).notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }),
    storageKey: text("storage_key"),
    errorCode: varchar("error_code", { length: 64 }),
    errorMessage: text("error_message"),
    requesterHash: varchar("requester_hash", { length: 64 }).notNull(),
    isHidden: boolean("is_hidden").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => [
    check("chk_conversion_jobs_progress_pct", sql`${table.progressPct} BETWEEN 0 AND 100`),
    index("idx_jobs_user_history").on(table.userId, table.isHidden, table.createdAt.desc()),
    index("idx_jobs_requester_created").on(table.requesterHash, table.createdAt.desc()),
    index("idx_jobs_status_expires").on(table.status, table.expiresAt),
  ]
);

export const platformHealth = pgTable("platform_health", {
  platform: platformEnum("platform").primaryKey(),
  isEnabled: boolean("is_enabled").default(true).notNull(),
  status: varchar("status", { length: 24 }).default("operational").notNull(),
  statusNote: text("status_note"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const changelogEntries = pgTable("changelog_entries", {
  id: serial("id").primaryKey(),
  version: varchar("version", { length: 24 }).notNull(),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }).defaultNow().notNull(),
});
