import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: [
        "src/lib/**/*.ts",
        "src/server/services/**/*.ts",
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
      },
    },
  },
});
