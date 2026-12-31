import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { changelogEntries, platformHealth } from "@/lib/db/schema";
import { logger } from "@/lib/logger";

const INITIAL_PLATFORMS = [
  {
    platform: "youtube" as const,
    isEnabled: true,
    status: "operational",
    statusNote: null,
  },
  {
    platform: "tiktok" as const,
    isEnabled: true,
    status: "operational",
    statusNote: null,
  },
  {
    platform: "instagram_story" as const,
    isEnabled: true,
    status: "operational",
    statusNote: "Beta support for public active stories.",
  },
];

const INITIAL_CHANGELOG = {
  version: "v1.2.0",
  title: "Rilis awal CaffConvert v1.2",
  summary:
    "Mendukung ekstraksi YouTube dan TikTok (MP3/MP4), pratinjau Instagram Story Beta publik, autentikasi hybrid @gmail.com dengan JWT ganda, riwayat konversi, dan penyimpanan sementara 30 menit.",
};

async function runSeed(): Promise<void> {
  const db = getDb();

  for (const entry of INITIAL_PLATFORMS) {
    await db
      .insert(platformHealth)
      .values(entry)
      .onConflictDoNothing({ target: platformHealth.platform });
  }

  const existingChangelog = await db
    .select({ id: changelogEntries.id })
    .from(changelogEntries)
    .where(eq(changelogEntries.version, INITIAL_CHANGELOG.version))
    .limit(1);

  if (existingChangelog.length === 0) {
    await db.insert(changelogEntries).values(INITIAL_CHANGELOG);
  }

  logger.info("Seed completed successfully");
}

runSeed()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    logger.error("Seed failed", undefined, error);
    process.exit(1);
  });
