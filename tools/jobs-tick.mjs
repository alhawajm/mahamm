import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import { tickClock } from "../src/server/jobs/arguments.ts";

async function main() {
  const args = process.argv.slice(2);
  const clock = tickClock(args);
  const localEnv = resolve(process.cwd(), ".env");
  if (existsSync(localEnv)) loadEnvFile(localEnv);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  const url = new URL(connectionString);
  if (!["postgres:", "postgresql:"].includes(url.protocol))
    throw new Error("Jobs require a PostgreSQL connection.");
  if (
    args.length &&
    (process.env.NODE_ENV === "production" ||
      !decodeURIComponent(url.pathname.slice(1)).endsWith("_test"))
  )
    throw new Error(
      "Simulation requires an isolated PostgreSQL _test database.",
    );
  const [{ PrismaPg }, { PrismaClient }, { runJobsTick }, { getMailRuntime }] =
    await Promise.all([
      import("@prisma/adapter-pg"),
      import("../src/generated/prisma/client.ts"),
      import("../src/server/jobs/tick.ts"),
      import("../src/server/notify/mail-runtime.ts"),
    ]);
  const database = new PrismaClient({
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 }),
    log: [],
    errorFormat: "minimal",
  });
  try {
    const result = await runJobsTick(database, clock, {
      mail: args.length ? null : getMailRuntime(),
    });
    console.log(JSON.stringify(result));
    if (
      result.failures.length ||
      result.digest?.failed ||
      result.heldPush?.failed
    )
      process.exitCode = 1;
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
