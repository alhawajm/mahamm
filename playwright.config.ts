import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3000";

export default defineConfig({
  testDir: "./tests/e2e",
  testIgnore: [
    "**/j02-capture.spec.ts",
    "**/j03-inbox.spec.ts",
    "**/j04-plan-my-day.spec.ts",
    "**/j05-my-day.spec.ts",
    "**/j06-review.spec.ts",
    "**/j07-overdue-decisions.spec.ts",
    "**/j08-weekly-review.spec.ts",
    "**/j-attachments.spec.ts",
    "**/j-home-calendar.spec.ts",
    "**/j-my-tasks.spec.ts",
    "**/j-recurring-tasks.spec.ts",
  ],
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: 2,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    { name: "phone", use: { viewport: { width: 375, height: 844 } } },
    { name: "desktop", use: { viewport: { width: 1440, height: 1000 } } },
  ],
  webServer: {
    command: "pnpm start",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      AUTH_URL: baseURL,
      AUTH_SECRET: randomBytes(32).toString("hex"),
      AUTH_TEST_MODE: "0",
      AUTH_PERSONAL_INVITES: "0",
      AUTH_MICROSOFT_ENTRA_ID_ID: "",
      AUTH_MICROSOFT_ENTRA_ID_SECRET: "",
      AUTH_MICROSOFT_ENTRA_ID_ISSUER: "",
      ADMIN_EMAILS: "",
      ADMIN_MICROSOFT_OIDS: "",
      DATABASE_URL: "",
      DIRECT_URL: "",
    },
  },
});
