import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { tickClock } from "../src/server/jobs/arguments.ts";
import { tick } from "../src/server/jobs/tick.ts";

async function main() {
  const clock = tickClock(process.argv.slice(2));
  const localEnv = resolve(process.cwd(), ".env");
  if (existsSync(localEnv)) loadEnvFile(localEnv);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol))
    throw new Error("Jobs require a PostgreSQL connection.");
  const database = new PrismaClient({
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 }),
    log: [],
    errorFormat: "minimal",
  });
  try {
    console.log(JSON.stringify(await tick(database, clock)));
  } finally {
    await database.$disconnect();
  }
}

main().catch(() => {
  // Never print a raw Prisma/parser error, connection URL, or supplied argument.
  console.error(
    "Jobs tick failed. Check arguments, database configuration and migrations.",
  );
  process.exitCode = 1;
});
