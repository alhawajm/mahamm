import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { parseEnv } from "node:util";
import { describe, expect, test } from "vitest";

const payload = {
  tenantId: "11111111-2222-4333-8444-555555555555",
  clientId: "22222222-3333-4444-8555-666666666666",
  adminOid: "33333333-4444-4555-8666-777777777777",
  adminEmail: "owner@company.example",
  clientSecret: "fixture-only-client~secret-1234567890",
};

function run(input: string, initial: string) {
  const tempRoot = resolve(tmpdir());
  const directory = mkdtempSync(join(tempRoot, "mahamm-entra-config-"));
  try {
    mkdirSync(join(directory, "tools"));
    copyFileSync(
      resolve("tools/configure-entra.mjs"),
      join(directory, "tools/configure-entra.mjs"),
    );
    writeFileSync(join(directory, ".env"), initial);
    const result = spawnSync(
      process.execPath,
      [join(directory, "tools/configure-entra.mjs")],
      {
        input,
        encoding: "utf8",
        timeout: 15_000,
      },
    );
    return {
      result,
      content: readFileSync(join(directory, ".env"), "utf8"),
    };
  } finally {
    if (
      !resolve(directory).startsWith(tempRoot + sep) ||
      !basename(directory).startsWith("mahamm-entra-config-")
    )
      throw new Error("Unexpected disposable test directory.");
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("private Entra environment configuration", () => {
  test("preserves database/user settings and existing cookie secret without exposing values", () => {
    const initial =
      "# private fixture\r\nDATABASE_URL=postgresql://keep-me\r\nAUTH_SECRET=existing-cookie-secret-do-not-change\r\nAUTH_TEST_MODE=1\r\nADMIN_EMAILS=old@example.com\r\n";
    const { result, content } = run(JSON.stringify(payload) + "\n", initial);
    expect(result.status).toBe(0);
    const parsed = parseEnv(content);
    expect(parsed.DATABASE_URL).toBe("postgresql://keep-me");
    expect(parsed.AUTH_SECRET).toBe("existing-cookie-secret-do-not-change");
    expect(parsed.AUTH_MICROSOFT_ENTRA_ID_SECRET).toBe(payload.clientSecret);
    expect(parsed.ADMIN_EMAILS).toBe(payload.adminEmail);
    expect(parsed.ADMIN_MICROSOFT_OIDS).toBe(payload.adminOid);
    expect(parsed.AUTH_TEST_MODE).toBe("0");
    expect(content).toContain("# private fixture\r\n");
    for (const hidden of [
      payload.clientSecret,
      parsed.DATABASE_URL,
      parsed.AUTH_SECRET,
    ]) {
      expect(result.stdout + result.stderr).not.toContain(hidden);
    }
  });

  test("creates a strong cookie secret and replaces duplicate target keys once", () => {
    const initial = "AUTH_SECRET=\nAUTH_TEST_MODE=1\nAUTH_TEST_MODE=1\n";
    const { result, content } = run(JSON.stringify(payload) + "\n", initial);
    expect(result.status).toBe(0);
    const parsed = parseEnv(content);
    expect(parsed.AUTH_SECRET).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(content.match(/^AUTH_TEST_MODE=/gm)).toHaveLength(1);
    expect(result.stdout + result.stderr).not.toContain(parsed.AUTH_SECRET);
  });

  test.each([
    { ...payload, clientSecret: "masked***credential-value" },
    { ...payload, clientSecret: payload.clientId },
    { ...payload, clientSecret: payload.clientSecret + "\nINJECTED=true" },
    { ...payload, clientSecret: payload.clientSecret + "\n" },
    { ...payload, adminEmail: payload.adminEmail + "\r\n" },
    { ...payload, tenantId: payload.tenantId + "\n" },
  ])(
    "rejects invalid values without changing the file or logging the payload %#",
    (invalid) => {
      const initial = "DATABASE_URL=preserve-me\nAUTH_SECRET=\n";
      const { result, content } = run(JSON.stringify(invalid) + "\n", initial);
      expect(result.status).toBe(1);
      expect(content).toBe(initial);
      expect(result.stdout + result.stderr).not.toContain(invalid.clientSecret);
    },
  );

  test.each([
    "AUTH_TEST_MODE=1\nexport AUTH_TEST_MODE = 1\nAUTH_SECRET=existing-cookie-fixture\n",
    ' auth_test_mode = 1\nexport auth_secret = "existing-cookie-fixture"\n',
  ])(
    "normalizes exported/spaced/case variants and removes effective duplicates %#",
    (initial) => {
      const { result, content } = run(JSON.stringify(payload) + "\n", initial);
      expect(result.status).toBe(0);
      const parsed = parseEnv(content);
      expect(parsed.AUTH_TEST_MODE).toBe("0");
      expect(parsed.AUTH_SECRET).toBe("existing-cookie-fixture");
      expect(content.match(/^AUTH_TEST_MODE=/gm)).toHaveLength(1);
      expect(parsed.auth_test_mode).toBeUndefined();
    },
  );

  test("incomplete private-pipe input cannot change settings or leak its content", () => {
    const { result, content } = run(
      JSON.stringify(payload),
      "AUTH_TEST_MODE=1\n",
    );
    expect(result.status).toBe(1);
    expect(content).toBe("AUTH_TEST_MODE=1\n");
    expect(result.stdout + result.stderr).not.toContain(payload.clientSecret);
  });

  test("malformed input is not echoed in parser errors", () => {
    const input = '{"clientSecret":"sensitive-fixture-only"\n';
    const { result, content } = run(input, "AUTH_TEST_MODE=0\n");
    expect(result.status).toBe(1);
    expect(content).toBe("AUTH_TEST_MODE=0\n");
    expect(result.stdout + result.stderr).not.toContain(
      "sensitive-fixture-only",
    );
  });
});
