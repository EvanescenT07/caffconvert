import "dotenv/config";
import { getDb, type DbClient } from "@/lib/db";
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
  let db: DbClient | null = null;
  try {
    db = getDb();

    for (const entry of INITIAL_PLATFORMS) {
      await db.platformHealth.upsert({
        where: { platform: entry.platform },
        create: entry,
        update: {},
      });
    }

    const existingChangelog = await db.changelogEntry.findFirst({
      where: { version: INITIAL_CHANGELOG.version },
      select: { id: true },
    });

    if (!existingChangelog) {
      await db.changelogEntry.create({ data: INITIAL_CHANGELOG });
    }

    logger.info("Seed completed successfully");
  } finally {
    if (db) {
      await db.$disconnect();
    }
  }
}

runSeed()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    logger.error("Seed failed", undefined, error);
    process.exit(1);
  });
