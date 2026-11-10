import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { defineConfig } from "prisma/config";

const localEnv = new URL("./.env", import.meta.url);
if (existsSync(localEnv)) loadEnvFile(localEnv);

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed-cli.ts",
  },
  // Generation needs no secret. Database commands reject an empty URL.
  datasource: { url: process.env.DIRECT_URL || process.env.DATABASE_URL || "" },
});
