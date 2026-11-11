import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { defineConfig } from "vitest/config";

const localEnv = new URL("./.env", import.meta.url);
if (existsSync(localEnv)) loadEnvFile(localEnv);

export default defineConfig({
  test: {
    environment: "node",
    // Fixture-owning files share one isolated Postgres database.
    fileParallelism: false,
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: [
        "src/lib/**/*.ts",
        "src/server/services/**/*.ts",
        "src/server/jobs/**/*.ts",
        "tools/{backup-format,backup,restore-backup}.ts",
        "src/server/auth/{config,environment,identity,permissions,test-personas}.ts",
        "tools/design-guards.mjs",
        "tools/eslint-rules.mjs",
      ],
      thresholds: {
        "src/lib/**": {
          statements: 95,
          branches: 95,
          functions: 95,
          lines: 95,
        },
        "src/server/services/**": {
          statements: 85,
          branches: 85,
          functions: 85,
          lines: 85,
        },
        "src/server/jobs/**": {
          statements: 95,
          branches: 95,
          functions: 95,
          lines: 95,
        },
        "src/server/auth/**": {
          statements: 95,
          branches: 95,
          functions: 95,
          lines: 95,
        },
      },
    },
  },
});
