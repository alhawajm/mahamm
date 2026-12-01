import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import auth from "./playwright.auth.config";

const directory = (process.env.MAHAMM_PLAYWRIGHT_ATTACHMENTS_DIR ??=
  mkdtempSync(join(tmpdir(), "mahamm-attachments-")));
const server = auth.webServer;
if (!server || Array.isArray(server))
  throw new Error("Expected the attachment auth fixture server.");

export default defineConfig({
  ...auth,
  testMatch: "e2e/j-attachments.spec.ts",
  outputDir: "test-results/attachments",
  reporter: process.env.CI
    ? [
        ["github"],
        [
          "html",
          { open: "never", outputFolder: "playwright-report/attachments" },
        ],
      ]
    : "list",
  globalTeardown: fileURLToPath(
    new URL("./tests/helpers/attachment-browser-cleanup.ts", import.meta.url),
  ),
  webServer: {
    ...server,
    env: { ...server.env, MAHAMM_TEST_ATTACHMENTS_DIR: directory },
  },
});
