import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { defineConfig } from "@playwright/test";

const localEnv = new URL("./.env", import.meta.url);
if (existsSync(localEnv)) loadEnvFile(localEnv);

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl)
  throw new Error("TEST_DATABASE_URL is required for auth HTTP tests.");
let testDatabase: URL;
try {
  testDatabase = new URL(databaseUrl);
  if (!decodeURIComponent(testDatabase.pathname.slice(1)).endsWith("_test")) {
    throw new Error("Invalid test database.");
  }
} catch {
  throw new Error(
    "Auth HTTP tests require a dedicated PostgreSQL database ending in _test.",
  );
}
if (!["postgres:", "postgresql:"].includes(testDatabase.protocol)) {
  throw new Error("TEST_DATABASE_URL must use PostgreSQL.");
}

const baseURL = "http://localhost:3104";
// The fixture and its workers share a disposable signing key.
process.env.MAHAMM_TEST_PUSH_ACTION_SECRET ??= randomBytes(32).toString("hex");
const pushActionSecret = process.env.MAHAMM_TEST_PUSH_ACTION_SECRET;

export default defineConfig({
  testDir: "./tests",
  testMatch: [
    "auth/**/*.spec.ts",
    "e2e/j02-capture.spec.ts",
    "e2e/j03-inbox.spec.ts",
    "e2e/j04-plan-my-day.spec.ts",
    "e2e/j05-my-day.spec.ts",
    "e2e/j06-review.spec.ts",
    "e2e/j07-overdue-decisions.spec.ts",
    "e2e/j08-weekly-review.spec.ts",
    "e2e/j-home-calendar.spec.ts",
    "e2e/j-my-tasks.spec.ts",
    "e2e/j-recurring-tasks.spec.ts",
  ],
  snapshotPathTemplate:
    "{testDir}/{testFileDir}/{testFileName}-snapshots/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  outputDir: "test-results/auth",
  reporter: process.env.CI
    ? [
        ["github"],
        ["html", { open: "never", outputFolder: "playwright-report/auth" }],
      ]
    : "list",
  // Do not retain CSRF tokens or session cookies in request traces.
  use: { baseURL, trace: "off" },
  projects: [{ name: "auth-api" }],
  webServer: {
    command: "pnpm exec next dev --hostname localhost --port 3104",
    url: baseURL + "/api/auth/csrf",
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      NODE_ENV: "development",
      AUTH_URL: baseURL,
      AUTH_TEST_MODE: "1",
      AUTH_PERSONAL_INVITES: "1",
      AUTH_SECRET: randomBytes(32).toString("hex"),
      PUSH_ACTION_SECRET: pushActionSecret,
      DATABASE_URL: databaseUrl,
      DIRECT_URL: databaseUrl,
      // This suite must never initialize real Microsoft/Graph sign-in.
      AUTH_MICROSOFT_ENTRA_ID_ID: "",
      AUTH_MICROSOFT_ENTRA_ID_SECRET: "",
      AUTH_MICROSOFT_ENTRA_ID_ISSUER: "",
      ADMIN_EMAILS: "",
      ADMIN_MICROSOFT_OIDS: "",
    },
  },
});
