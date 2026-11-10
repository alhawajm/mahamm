import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import mahamm from "./tools/eslint-rules.mjs";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "design/**",
    "src/generated/prisma/**",
  ]),
  { rules: { "import/order": "error" } },
  {
    files: ["**/*.{ts,tsx}"],
    rules: { "@typescript-eslint/no-explicit-any": "error" },
  },
  {
    files: ["src/**/*.{ts,tsx,js,jsx,mjs}"],
    plugins: { mahamm },
    rules: {
      "mahamm/semantic-colors": "error",
      "mahamm/logical-layout": "error",
    },
  },
  {
    files: ["src/{app,components,features}/**/*.{tsx,jsx}"],
    plugins: { mahamm },
    rules: { "mahamm/no-literal-ui-strings": "error" },
  },
]);
