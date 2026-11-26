import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vitest";

const cwd = mkdtempSync(join(tmpdir(), "mahamm-jobs-cli-unit-"));
const loader = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const script = fileURLToPath(
  new URL("../../tools/jobs-tick.mjs", import.meta.url),
);
afterAll(() => rmdirSync(cwd));

function invoke(args: string[], databaseUrl = "") {
  return spawnSync(process.execPath, ["--import", loader, script, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10_000,
    // No inherited auth/database secrets, and no .env exists in this empty cwd.
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
    },
  });
}

describe("one-shot scheduler CLI failure boundary", () => {
  test("fails cleanly without database credentials", () => {
    const result = invoke([]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.trim()).toBe(
      "Jobs tick failed. Check arguments, database configuration and migrations.",
    );
  });
  test("never echoes a malformed argument", () => {
    const sentinel = "unit-private-argument-must-not-appear";
    const result = invoke([`--now=${sentinel}`]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.includes(sentinel)).toBe(false);
    expect(result.stderr.includes("RangeError")).toBe(false);
  });
  test("never echoes malformed connection configuration", () => {
    const sentinel = "unit-private-database-value-must-not-appear";
    const result = invoke([], sentinel);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.includes(sentinel)).toBe(false);
    expect(result.stderr.includes("TypeError")).toBe(false);
  });
  test("rejects a non-PostgreSQL URL before attempting a connection", () => {
    const result = invoke([], "https://unit-private-host.invalid/database");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.includes("unit-private-host")).toBe(false);
  });

  test("refuses simulated rules on a database outside the isolated test naming convention", () => {
    const result = invoke(
      ["--now=2026-10-28T10:00:00+03:00"],
      "postgresql://unit-private-host.invalid/production",
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.includes("unit-private-host")).toBe(false);
  });
});
