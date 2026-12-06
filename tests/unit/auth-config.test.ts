import type {
  Account,
  AuthError,
  NextAuthConfig,
  Session,
  User,
} from "next-auth";
import type { JWT } from "next-auth/jwt";
import { afterEach, describe, expect, test, vi } from "vitest";

import { personalPasskeyProviderId } from "../../src/lib/personal-passkeys";
import {
  createAuthConfig,
  TEST_PROVIDER_ID,
  type AuthDependencies,
} from "../../src/server/auth/config";
import { readAuthEnvironment } from "../../src/server/auth/environment";
import type { SessionIdentity } from "../../src/server/auth/identity";

const tenantId = "11111111-2222-4333-8444-555555555555";
const microsoftId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const microsoftEnvironment = {
  NODE_ENV: "development",
  AUTH_SECRET: "unit-auth-secret-never-used-for-a-real-deployment",
  AUTH_MICROSOFT_ENTRA_ID_ID: "22222222-3333-4444-8555-666666666666",
  AUTH_MICROSOFT_ENTRA_ID_SECRET: "unit-microsoft-client-secret",
  AUTH_MICROSOFT_ENTRA_ID_ISSUER: `https://login.microsoftonline.com/${tenantId}/v2.0`,
};
const identity: SessionIdentity = {
  id: "mahamm-user-sara",
  email: "sara@example.invalid",
  nameEn: "Sara",
  nameAr: "سارة",
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const claims = {
  oid: microsoftId,
  tid: tenantId,
  iss: microsoftEnvironment.AUTH_MICROSOFT_ENTRA_ID_ISSUER,
  email: identity.email,
  name: identity.nameEn,
  acct: 0,
};

function dependencies() {
  return {
    resolveMicrosoft: vi
      .fn<AuthDependencies["resolveMicrosoft"]>()
      .mockResolvedValue(identity),
    getActiveIdentity: vi
      .fn<AuthDependencies["getActiveIdentity"]>()
      .mockResolvedValue(identity),
    resolveTestPersona: vi
      .fn<AuthDependencies["resolveTestPersona"]>()
      .mockResolvedValue(identity),
  };
}

function provider(config: NextAuthConfig, id: string) {
  for (const entry of config.providers) {
    const current = typeof entry === "function" ? entry() : entry;
    if (current.id === id) return current;
  }
  throw new Error(`Expected configured provider ${id}.`);
}

function microsoftAccount(): Account {
  return {
    provider: "microsoft-entra-id",
    providerAccountId: microsoftId,
    type: "oidc",
  };
}

type Callbacks = NonNullable<NextAuthConfig["callbacks"]>;
type JwtInput = Parameters<NonNullable<Callbacks["jwt"]>>[0];
type SessionInput = Parameters<NonNullable<Callbacks["session"]>>[0];

function jwt(config: NextAuthConfig, overrides: Partial<JwtInput> = {}) {
  return config.callbacks!.jwt!({
    token: {},
    user: {},
    account: null,
    ...overrides,
  });
}

function existingToken(): JWT {
  return {
    sub: identity.id,
    mahammProvider: "microsoft-entra-id",
    mahammTenant: tenantId,
    mahammIdentity: identity,
  };
}

function existingSession(): Session {
  return {
    expires: "2026-11-10T12:00:00.000Z",
    user: {
      id: "stale-user",
      name: "Stale name",
      nameAr: null,
      email: "stale@example.invalid",
      role: "ADMIN",
      locale: "en",
      theme: "LIGHT",
      image: "https://example.invalid/stale-photo",
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("opt-in personal passkey provider", () => {
  const origin = "https://mahamm.example.invalid";
  const environment = readAuthEnvironment({
    ...microsoftEnvironment,
    NODE_ENV: "production",
    AUTH_TEST_MODE: "1",
    AUTH_PERSONAL_INVITES: "1",
    AUTH_URL: origin,
  });
  const account = {
    provider: personalPasskeyProviderId,
    providerAccountId: identity.id,
    type: "credentials",
  } as const satisfies Account;

  test("keeps Entra and adds only the explicitly enabled passkey provider in production", () => {
    const deps = { ...dependencies(), resolvePersonalPasskey: vi.fn() };
    const config = createAuthConfig(environment, deps);
    expect(
      config.providers.map(
        (item) => (typeof item === "function" ? item() : item).id,
      ),
    ).toEqual(["microsoft-entra-id", personalPasskeyProviderId]);
    expect(provider(config, "microsoft-entra-id")).toMatchObject({
      type: "oidc",
      issuer: microsoftEnvironment.AUTH_MICROSOFT_ENTRA_ID_ISSUER,
    });
    expect(() =>
      provider(
        createAuthConfig(environment, dependencies()),
        personalPasskeyProviderId,
      ),
    ).toThrow();
    const disabled = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      deps,
    );
    expect(() => provider(disabled, personalPasskeyProviderId)).toThrow();
    expect(deps.resolvePersonalPasskey).not.toHaveBeenCalled();
  });

  test("enforces exact same-origin policy and binds only the verified active app identity", async () => {
    const resolvePersonalPasskey = vi
      .fn<NonNullable<AuthDependencies["resolvePersonalPasskey"]>>()
      .mockResolvedValue(identity);
    const config = createAuthConfig(environment, {
      ...dependencies(),
      resolvePersonalPasskey,
    });
    const passkey = provider(config, personalPasskeyProviderId);
    if (passkey.type !== "credentials")
      throw new Error("Missing passkey credentials provider.");
    const makeRequest = (headers: Record<string, string>) =>
      new Request(`${origin}/api/auth/callback/${personalPasskeyProviderId}`, {
        method: "POST",
        headers,
      });
    const fields = {
      proof: "verified-only",
      id: "forged-app-identity",
      role: "ADMIN",
    };
    const rejectedHeaders: Record<string, string>[] = [
      {},
      { Origin: "https://other.example.invalid" },
      { Origin: `${origin}:8443` },
      { Origin: origin, "Sec-Fetch-Site": "cross-site" },
    ];
    for (const headers of rejectedHeaders) {
      await expect(
        passkey.authorize(fields, makeRequest(headers)),
      ).resolves.toBeNull();
    }
    expect(resolvePersonalPasskey).not.toHaveBeenCalled();

    const request = makeRequest({
      Origin: origin,
      "Sec-Fetch-Site": "same-origin",
    });
    await expect(passkey.authorize(fields, request)).resolves.toEqual({
      id: identity.id,
      mahammId: identity.id,
      name: identity.nameEn,
      email: identity.email,
      image: null,
    });
    expect(resolvePersonalPasskey).toHaveBeenCalledExactlyOnceWith(
      fields.proof,
      request,
    );
    resolvePersonalPasskey.mockResolvedValueOnce({
      ...identity,
      active: false,
    });
    await expect(passkey.authorize(fields, request)).resolves.toBeNull();
  });

  test("refreshes personal JWT identity and rejects disabled, inactive or mismatched sessions", async () => {
    const deps = { ...dependencies(), resolvePersonalPasskey: vi.fn() };
    const config = createAuthConfig(environment, deps);
    await expect(
      config.callbacks!.signIn!({
        account,
        user: { id: "forged-app-identity" },
      }),
    ).resolves.toBe(false);
    await expect(
      config.callbacks!.signIn!({ account, user: { mahammId: identity.id } }),
    ).resolves.toBe(true);
    await expect(
      jwt(config, { account, user: { id: "forged-app-identity" } }),
    ).resolves.toBeNull();
    const token = await jwt(config, {
      account,
      user: { id: "provider-id", mahammId: identity.id },
    });
    expect(token).toMatchObject({
      sub: identity.id,
      mahammProvider: personalPasskeyProviderId,
      mahammTenant: "personal",
      mahammIdentity: identity,
    });
    deps.getActiveIdentity.mockClear();
    await expect(
      jwt(config, { token: { ...token, mahammTenant: tenantId } }),
    ).resolves.toBeNull();
    const disabled = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      deps,
    );
    await expect(jwt(disabled, { token: { ...token } })).resolves.toBeNull();
    expect(deps.getActiveIdentity).not.toHaveBeenCalled();
    deps.getActiveIdentity.mockResolvedValueOnce({
      ...identity,
      active: false,
    });
    await expect(jwt(config, { token: { ...token } })).resolves.toBeNull();
    expect(deps.getActiveIdentity).toHaveBeenCalledExactlyOnceWith(identity.id);
  });
});

describe("authentication provider configuration", () => {
  test("uses JWT sessions and does not resolve identities while constructing config", () => {
    const injected = dependencies();
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      injected,
    );

    expect(config.session?.strategy).toBe("jwt");
    expect(config.debug).toBe(false);
    expect(injected.resolveMicrosoft).not.toHaveBeenCalled();
    expect(injected.getActiveIdentity).not.toHaveBeenCalled();
    expect(injected.resolveTestPersona).not.toHaveBeenCalled();
  });

  test("excludes Credentials in production even when test mode is requested", () => {
    const config = createAuthConfig(
      readAuthEnvironment({
        ...microsoftEnvironment,
        NODE_ENV: "production",
        AUTH_TEST_MODE: "1",
      }),
      dependencies(),
    );
    expect(config.providers).toHaveLength(1);
    expect(provider(config, "microsoft-entra-id").type).toBe("oidc");
    expect(() => provider(config, TEST_PROVIDER_ID)).toThrow();
  });

  test("disables Microsoft without configuration and offers test personas only when enabled", () => {
    const off = createAuthConfig(readAuthEnvironment({}), dependencies());
    const local = createAuthConfig(
      readAuthEnvironment({
        NODE_ENV: "test",
        AUTH_TEST_MODE: "1",
        AUTH_SECRET: microsoftEnvironment.AUTH_SECRET,
      }),
      dependencies(),
    );

    expect(off.providers).toEqual([]);
    expect(local.providers).toHaveLength(1);
    expect(provider(local, TEST_PROVIDER_ID).type).toBe("credentials");
  });

  test("maps provider claims without fetching a Graph photo", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("Network forbidden"));
    vi.stubGlobal("fetch", fetch);
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      dependencies(),
    );
    const microsoft = provider(config, "microsoft-entra-id");
    if (microsoft.type !== "oidc" || !microsoft.profile)
      throw new Error("Expected OIDC profile mapping.");

    expect(microsoft.options?.issuer).toBe(
      microsoftEnvironment.AUTH_MICROSOFT_ENTRA_ID_ISSUER,
    );
    expect(microsoft.issuer).toBe(
      microsoftEnvironment.AUTH_MICROSOFT_ENTRA_ID_ISSUER,
    );
    expect(microsoft.profile).toBe(microsoft.options?.profile);
    expect(microsoft.idToken).not.toBe(false);
    expect(await microsoft.profile(claims, {})).toEqual({
      id: microsoftId,
      name: identity.nameEn,
      email: identity.email,
      image: null,
    });
    expect(
      await microsoft.profile(
        { preferred_username: "fallback@example.invalid", oid: 42, name: null },
        {},
      ),
    ).toEqual({
      id: "",
      name: "",
      email: "fallback@example.invalid",
      image: null,
    });
    expect(await microsoft.profile({}, {})).toEqual({
      id: "",
      name: "",
      email: null,
      image: null,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  test("logs a generic failure without leaking error payloads or secrets", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      dependencies(),
    );
    const failure = new Error(
      `${microsoftEnvironment.AUTH_MICROSOFT_ENTRA_ID_SECRET}: private request body`,
    ) as AuthError;
    config.logger!.error!(failure);

    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      microsoftEnvironment.AUTH_MICROSOFT_ENTRA_ID_SECRET,
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      "private request body",
    );
  });
});

describe("sign-in identity mapping", () => {
  test.each([false, true])(
    "refreshes the verified member's photo without changing the session (refresh fails: %s)",
    async (fails) => {
      const refresh =
        vi.fn<NonNullable<AuthDependencies["refreshMicrosoftProfilePhoto"]>>();
      if (fails) refresh.mockRejectedValue(new Error("Photo unavailable"));
      else refresh.mockResolvedValue(undefined);
      const injected = dependencies();
      const config = createAuthConfig(
        readAuthEnvironment(microsoftEnvironment),
        { ...injected, refreshMicrosoftProfilePhoto: refresh },
      );
      const accessToken = "test-graph-access-token";
      const account = { ...microsoftAccount(), access_token: accessToken };
      const user: User = {};
      await expect(
        config.callbacks!.signIn!({ user, account, profile: claims }),
      ).resolves.toBe(true);
      expect(refresh).toHaveBeenCalledExactlyOnceWith(identity.id, accessToken);
      expect(
        injected.resolveMicrosoft.mock.invocationCallOrder[0],
      ).toBeLessThan(refresh.mock.invocationCallOrder[0]);

      const token = await jwt(config, { user, account });
      expect(token).toMatchObject({ sub: identity.id, picture: null });
      expect(JSON.stringify(token)).not.toContain(accessToken);
    },
  );

  test("skips photo sync without a delegated token or verified identity", async () => {
    const injected = dependencies();
    const refresh =
      vi.fn<NonNullable<AuthDependencies["refreshMicrosoftProfilePhoto"]>>();
    const config = createAuthConfig(readAuthEnvironment(microsoftEnvironment), {
      ...injected,
      refreshMicrosoftProfilePhoto: refresh,
    });
    await expect(
      config.callbacks!.signIn!({
        user: {},
        account: microsoftAccount(),
        profile: claims,
      }),
    ).resolves.toBe(true);
    injected.resolveMicrosoft.mockResolvedValueOnce(null);
    await expect(
      config.callbacks!.signIn!({
        user: {},
        account: {
          ...microsoftAccount(),
          access_token: "test-graph-access-token",
        },
        profile: { ...claims, acct: 1 },
      }),
    ).resolves.toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("passes verified claims to identity resolution and carries the persisted Mahamm ID", async () => {
    const injected = dependencies();
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      injected,
    );
    const user: User = {
      id: "authjs-random-provider-user",
      email: "old@example.invalid",
    };
    expect(
      await config.callbacks!.signIn!({
        user,
        account: microsoftAccount(),
        profile: claims,
      }),
    ).toBe(true);
    expect(injected.resolveMicrosoft).toHaveBeenCalledWith(claims);
    expect(user.mahammId).toBe(identity.id);

    const token = await jwt(config, {
      token: { sub: user.id },
      user,
      account: microsoftAccount(),
    });
    expect(token?.sub).toBe(identity.id);
    expect(token?.sub).not.toBe(user.id);
    expect(token?.mahammProvider).toBe("microsoft-entra-id");
    expect(token?.mahammTenant).toBe(tenantId);
  });

  test("denies failed or rejected Microsoft identity resolution", async () => {
    const injected = dependencies();
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      injected,
    );
    injected.resolveMicrosoft.mockResolvedValueOnce(null);
    expect(
      await config.callbacks!.signIn!({
        user: {},
        account: microsoftAccount(),
        profile: claims,
      }),
    ).toBe(false);
    injected.resolveMicrosoft.mockRejectedValueOnce(
      new Error("Identity unavailable"),
    );
    expect(
      await config.callbacks!.signIn!({
        user: {},
        account: microsoftAccount(),
        profile: claims,
      }),
    ).toBe(false);
  });

  test("accepts only the enabled persona provider and ignores supplied role fields", async () => {
    const injected = dependencies();
    const config = createAuthConfig(
      readAuthEnvironment({ ...microsoftEnvironment, AUTH_TEST_MODE: "1" }),
      injected,
    );
    const personas = provider(config, TEST_PROVIDER_ID);
    if (personas.type !== "credentials")
      throw new Error("Expected test Credentials provider.");
    const request = new Request(
      "http://127.0.0.1:3000/api/auth/callback/test-persona",
    );
    const user = await personas.authorize(
      {
        persona: "sara",
        role: "ADMIN",
        id: "attacker-user",
        csrfToken: "csrf-fixture",
      },
      request,
    );

    expect(injected.resolveTestPersona).toHaveBeenCalledWith("sara");
    expect(user).toEqual({
      id: identity.id,
      mahammId: identity.id,
      name: identity.nameEn,
      email: identity.email,
      image: null,
    });
    expect(
      await config.callbacks!.signIn!({
        user: user!,
        account: {
          provider: TEST_PROVIDER_ID,
          providerAccountId: identity.id,
          type: "credentials",
        },
      }),
    ).toBe(true);
    expect(
      await jwt(config, {
        token: {},
        user: user!,
        account: {
          provider: TEST_PROVIDER_ID,
          providerAccountId: identity.id,
          type: "credentials",
        },
      }),
    ).toMatchObject({
      sub: identity.id,
      mahammProvider: TEST_PROVIDER_ID,
      mahammTenant: "test",
    });
    injected.resolveTestPersona.mockResolvedValueOnce(null);
    expect(
      await personas.authorize({ persona: "unknown" }, request),
    ).toBeNull();
  });

  test("denies unrecognized, missing and unmapped sign-in providers", async () => {
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      dependencies(),
    );
    expect(await config.callbacks!.signIn!({ user: {}, account: null })).toBe(
      false,
    );
    expect(
      await config.callbacks!.signIn!({
        user: { mahammId: identity.id },
        account: {
          provider: "unrecognized",
          providerAccountId: "unknown",
          type: "oauth",
        },
      }),
    ).toBe(false);
    expect(
      await jwt(config, { user: {}, account: microsoftAccount() }),
    ).toBeNull();
    expect(
      await jwt(config, {
        user: { mahammId: identity.id },
        account: {
          provider: "unrecognized",
          providerAccountId: "unknown",
          type: "oauth",
        },
      }),
    ).toBeNull();
  });
});

describe("fresh server-authoritative JWT sessions", () => {
  test("reloads roles and preferences on each read and ignores client updates", async () => {
    const injected = dependencies();
    const refreshed: SessionIdentity = {
      ...identity,
      role: "MANAGER",
      locale: "ar",
      theme: "DARK",
    };
    injected.getActiveIdentity
      .mockResolvedValueOnce(identity)
      .mockResolvedValueOnce(refreshed);
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      injected,
    );
    const first = await jwt(config, { token: existingToken() });
    expect(first?.mahammIdentity).toEqual(identity);
    const second = await jwt(config, {
      token: { ...first, mahammIdentity: { ...identity, role: "ADMIN" } },
      trigger: "update",
      session: {
        user: {
          id: "attacker-user",
          role: "ADMIN",
          locale: "en",
          theme: "LIGHT",
        },
      },
    });

    expect(second?.mahammIdentity).toEqual(refreshed);
    expect(injected.getActiveIdentity.mock.calls).toEqual([
      [identity.id],
      [identity.id],
    ]);
    expect(second?.picture).toBeNull();
  });

  test.each([null, { ...identity, active: false }])(
    "revokes a missing or inactive database identity",
    async (current) => {
      const injected = dependencies();
      injected.getActiveIdentity.mockResolvedValue(current);
      const config = createAuthConfig(
        readAuthEnvironment(microsoftEnvironment),
        injected,
      );
      expect(await jwt(config, { token: existingToken() })).toBeNull();
    },
  );

  test("fails closed when the identity store throws", async () => {
    const injected = dependencies();
    injected.getActiveIdentity.mockRejectedValue(
      new Error("Database unavailable"),
    );
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      injected,
    );
    expect(await jwt(config, { token: existingToken() })).toBeNull();
  });

  test.each([
    {},
    { mahammProvider: "microsoft-entra-id", mahammTenant: tenantId },
    { sub: "", mahammProvider: "microsoft-entra-id", mahammTenant: tenantId },
    { sub: identity.id },
    { sub: identity.id, mahammProvider: 42 },
    { sub: identity.id, mahammProvider: "unrecognized" },
  ])(
    "rejects incomplete or unrecognized token provenance before database access: %j",
    async (token) => {
      const injected = dependencies();
      const config = createAuthConfig(
        readAuthEnvironment(microsoftEnvironment),
        injected,
      );
      expect(await jwt(config, { token })).toBeNull();
      expect(injected.getActiveIdentity).not.toHaveBeenCalled();
    },
  );

  test("revokes Microsoft cookies after the configured company tenant changes", async () => {
    const injected = dependencies();
    const changedTenant = "99999999-8888-4777-8666-555555555555";
    const config = createAuthConfig(
      readAuthEnvironment({
        ...microsoftEnvironment,
        AUTH_MICROSOFT_ENTRA_ID_ISSUER: `https://login.microsoftonline.com/${changedTenant}/v2.0`,
      }),
      injected,
    );
    expect(await jwt(config, { token: existingToken() })).toBeNull();
    expect(injected.getActiveIdentity).not.toHaveBeenCalled();
  });

  test("cannot refresh a test-originated cookie in production", async () => {
    const injected = dependencies();
    const config = createAuthConfig(
      readAuthEnvironment({
        ...microsoftEnvironment,
        NODE_ENV: "production",
        AUTH_TEST_MODE: "1",
      }),
      injected,
    );
    expect(
      await jwt(config, {
        token: {
          sub: identity.id,
          mahammProvider: TEST_PROVIDER_ID,
          mahammTenant: "test",
          mahammIdentity: { ...identity, role: "ADMIN" },
        },
      }),
    ).toBeNull();
    expect(injected.getActiveIdentity).not.toHaveBeenCalled();
  });

  test("exposes only the mapped current identity fields in the session", async () => {
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      dependencies(),
    );
    const session = existingSession();
    const token: JWT = {
      ...existingToken(),
      mahammIdentity: {
        ...identity,
        microsoftOid: microsoftId,
        privateSecret: "never-expose",
      },
    };
    // Auth.js's JWT-session path invokes this callback with session and token.
    const result = await config.callbacks!.session!({
      session,
      token,
    } as SessionInput);
    expect(result).toEqual({
      expires: session.expires,
      user: {
        id: identity.id,
        role: identity.role,
        locale: identity.locale,
        theme: identity.theme,
        name: identity.nameEn,
        nameAr: identity.nameAr,
        email: identity.email,
        image: null,
      },
    });
    expect(JSON.stringify(result)).not.toContain("never-expose");
  });

  test.each([
    undefined,
    null,
    { ...identity, active: false },
    { ...identity, role: "INVALID" },
  ])("rejects malformed session identity state", async (current) => {
    const config = createAuthConfig(
      readAuthEnvironment(microsoftEnvironment),
      dependencies(),
    );
    const token: JWT = { ...existingToken(), mahammIdentity: current };
    await expect(
      config.callbacks!.session!({
        session: existingSession(),
        token,
      } as SessionInput),
    ).rejects.toThrow();
  });
});
