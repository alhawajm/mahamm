import { afterEach, describe, expect, test, vi } from "vitest";

import { readAuthEnvironment } from "../../src/server/auth/environment";

const tenantId = "11111111-2222-4333-8444-555555555555";
const adminOid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const issuer = `https://login.microsoftonline.com/${tenantId}/v2.0`;
const microsoft = {
  NODE_ENV: "development",
  AUTH_SECRET: "unit-auth-secret-never-used-for-a-real-deployment",
  AUTH_MICROSOFT_ENTRA_ID_ID: "22222222-3333-4444-8555-666666666666",
  AUTH_MICROSOFT_ENTRA_ID_SECRET: "unit-microsoft-client-secret",
  AUTH_MICROSOFT_ENTRA_ID_ISSUER: issuer,
};

afterEach(() => vi.restoreAllMocks());

describe("personal passkey environment", () => {
  const enabled = {
    AUTH_PERSONAL_INVITES: "1",
    AUTH_SECRET: microsoft.AUTH_SECRET,
    AUTH_URL: "https://mahamm.example.invalid",
    NODE_ENV: "production",
  };

  test.each([undefined, "0", "true", " 1 "])(
    "stays disabled without the exact opt-in %j",
    (AUTH_PERSONAL_INVITES) => {
      expect(
        readAuthEnvironment({ ...enabled, AUTH_PERSONAL_INVITES }).personal,
      ).toBeUndefined();
    },
  );

  test("uses the exact secure app origin and permits HTTP on development localhost", () => {
    expect(readAuthEnvironment(enabled).personal).toEqual({
      origin: enabled.AUTH_URL,
      rpId: "mahamm.example.invalid",
      secret: enabled.AUTH_SECRET,
    });
    expect(
      readAuthEnvironment({
        ...enabled,
        NODE_ENV: "test",
        AUTH_URL: "http://localhost:3104/",
      }).personal,
    ).toEqual({
      origin: "http://localhost:3104",
      rpId: "localhost",
      secret: enabled.AUTH_SECRET,
    });
  });

  test.each([
    undefined,
    "http://mahamm.example.invalid",
    "http://localhost:3104",
    "https://username:password@mahamm.example.invalid/",
    "https://mahamm.example.invalid/subpath",
    "https://mahamm.example.invalid/?from=password",
    "https://mahamm.example.invalid/#fragment",
  ])(
    "fails closed on an unconfigured or invalid production origin %j",
    (AUTH_URL) => {
      expect(() => readAuthEnvironment({ ...enabled, AUTH_URL })).toThrow(
        /secure app origin/,
      );
    },
  );

  test("requires a secret and keeps credentials out of configuration errors", () => {
    expect(() => readAuthEnvironment({ ...enabled, AUTH_SECRET: " " })).toThrow(
      /AUTH_SECRET/,
    );
    expect(() =>
      readAuthEnvironment({
        ...enabled,
        AUTH_URL: "https://user:do-not-print@example.invalid/",
      }),
    ).not.toThrow(/do-not-print/);
  });
});

describe("explicit authentication environment", () => {
  test("leaves unconfigured authentication disabled without a common-tenant fallback", () => {
    expect(readAuthEnvironment({})).toEqual({
      secret: undefined,
      testMode: false,
    });
  });

  test.each([
    ["development", "1", true],
    ["test", "1", true],
    ["production", "1", false],
    ["development", "0", false],
    ["development", "true", false],
    ["development", undefined, false],
  ])(
    "guards test mode for NODE_ENV=%s and AUTH_TEST_MODE=%s",
    (mode, flag, enabled) => {
      expect(
        readAuthEnvironment({
          NODE_ENV: mode,
          AUTH_TEST_MODE: flag,
          AUTH_SECRET: microsoft.AUTH_SECRET,
        }).testMode,
      ).toBe(enabled);
    },
  );

  test.each([undefined, "", "   "])(
    "requires an explicit secret for test authentication: %j",
    (secret) => {
      expect(() =>
        readAuthEnvironment({
          NODE_ENV: "test",
          AUTH_TEST_MODE: "1",
          AUTH_SECRET: secret,
        }),
      ).toThrow(/AUTH_SECRET/);
    },
  );

  test.each([undefined, "", "   "])(
    "requires an explicit secret for Microsoft authentication: %j",
    (secret) => {
      expect(() =>
        readAuthEnvironment({ ...microsoft, AUTH_SECRET: secret }),
      ).toThrow(/AUTH_SECRET/);
    },
  );

  test.each([
    "AUTH_MICROSOFT_ENTRA_ID_ID",
    "AUTH_MICROSOFT_ENTRA_ID_SECRET",
    "AUTH_MICROSOFT_ENTRA_ID_ISSUER",
  ] as const)("rejects partial Microsoft configuration missing %s", (key) => {
    expect(() => readAuthEnvironment({ ...microsoft, [key]: "" })).toThrow(
      /incomplete/,
    );
  });

  test.each([
    "not a URL",
    "https://login.microsoftonline.com/common/v2.0",
    "https://login.microsoftonline.com/organizations/v2.0",
    "https://login.microsoftonline.com/consumers/v2.0",
    "https://login.microsoftonline.com/not-a-tenant/v2.0",
    `http://login.microsoftonline.com/${tenantId}/v2.0`,
    `https://login.microsoftonline.com.example.invalid/${tenantId}/v2.0`,
    `https://user@login.microsoftonline.com/${tenantId}/v2.0`,
    `https://user:password@login.microsoftonline.com/${tenantId}/v2.0`,
    `https://login.microsoftonline.com/${tenantId}/v2.0?tenant=another`,
    `https://login.microsoftonline.com/${tenantId}/v2.0#fragment`,
    `https://login.microsoftonline.com/${tenantId}/v2.0/`,
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0`,
  ])("rejects noncanonical or shared tenant issuer %s", (candidate) => {
    expect(() =>
      readAuthEnvironment({
        ...microsoft,
        AUTH_MICROSOFT_ENTRA_ID_ISSUER: candidate,
      }),
    ).toThrow();
  });

  test("canonicalizes a concrete tenant and both admin allowlists", () => {
    const configuration = readAuthEnvironment({
      ...microsoft,
      AUTH_SECRET: `  ${microsoft.AUTH_SECRET}  `,
      AUTH_MICROSOFT_ENTRA_ID_ID: ` ${microsoft.AUTH_MICROSOFT_ENTRA_ID_ID} `,
      AUTH_MICROSOFT_ENTRA_ID_ISSUER: `https://login.microsoftonline.com/${tenantId.toUpperCase()}/v2.0`,
      ADMIN_EMAILS: " ADMIN@EXAMPLE.INVALID, admin@example.invalid, ",
      ADMIN_MICROSOFT_OIDS: ` ${adminOid.toUpperCase()},${adminOid}, `,
    });

    expect(configuration.secret).toBe(microsoft.AUTH_SECRET);
    expect(configuration.microsoft).toEqual({
      issuer,
      tenantId,
      clientId: microsoft.AUTH_MICROSOFT_ENTRA_ID_ID,
      clientSecret: microsoft.AUTH_MICROSOFT_ENTRA_ID_SECRET,
      adminEmails: new Set(["admin@example.invalid"]),
      adminOids: new Set([adminOid]),
    });
  });

  test.each([
    { ADMIN_EMAILS: "admin@example.invalid" },
    { ADMIN_MICROSOFT_OIDS: adminOid },
  ])("rejects an unpaired admin bootstrap allowlist: %j", (bootstrap) => {
    expect(() => readAuthEnvironment({ ...microsoft, ...bootstrap })).toThrow(
      /both emails and Microsoft object IDs/,
    );
  });

  test("rejects a malformed bootstrap object ID", () => {
    expect(() =>
      readAuthEnvironment({
        ...microsoft,
        ADMIN_EMAILS: "admin@example.invalid",
        ADMIN_MICROSOFT_OIDS: "not-an-object-id",
      }),
    ).toThrow(/valid Microsoft object IDs/);
  });

  test("configuration failures do not log or include credentials in their message", () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const normalLog = vi.spyOn(console, "log").mockImplementation(() => {});
    const warningLog = vi.spyOn(console, "warn").mockImplementation(() => {});
    let failure: unknown;
    try {
      readAuthEnvironment({
        ...microsoft,
        AUTH_MICROSOFT_ENTRA_ID_ISSUER: `https://user:${microsoft.AUTH_MICROSOFT_ENTRA_ID_SECRET}@login.microsoftonline.com/${tenantId}/v2.0`,
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain(microsoft.AUTH_SECRET);
    expect(String(failure)).not.toContain(
      microsoft.AUTH_MICROSOFT_ENTRA_ID_SECRET,
    );
    expect(errorLog).not.toHaveBeenCalled();
    expect(normalLog).not.toHaveBeenCalled();
    expect(warningLog).not.toHaveBeenCalled();
  });
});
