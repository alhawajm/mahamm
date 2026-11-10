import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { assertDevelopmentSeed, seedDatabase } from "./seed.ts";

async function main() {
  assertDevelopmentSeed();
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL must identify the local development database.",
    );
  }
  const url = new URL(connectionString);
  const localHosts = new Set([
    "localhost",
    "127.0.0.1",
    "[::1]",
    "::1",
    "db",
    "postgres",
  ]);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !localHosts.has(url.hostname)
  ) {
    throw new Error(
      "Development fixture seeding only supports local PostgreSQL hosts.",
    );
  }

  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const counts = await seedDatabase(client);
    console.log(
      "Development fixtures seeded: " +
        counts.users +
        " users, " +
        counts.tasks +
        " tasks.",
    );
  } finally {
    await client.$disconnect();
  }
}

main().catch(() => {
  // Prisma errors may include inputs; do not print private fixture content or URLs.
  console.error(
    "Seed failed. Check local database configuration, migrations, and development-only restrictions.",
  );
  process.exitCode = 1;
});
