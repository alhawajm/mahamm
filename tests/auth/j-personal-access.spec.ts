import { createHash, randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import {
  issuedPersonalInvitationSchema,
  personalInvitationActorHeader,
} from "../../src/lib/personal-invitations";
import {
  personalPasskeyOptionsPath,
  personalPasskeyProviderId,
} from "../../src/lib/personal-passkeys";
import { personalChallengeCookie } from "../../src/server/auth/personal-passkey-challenge";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P1-12 personal access");
const issuer = "ali";
const issuerId = SEED_IDS.users[issuer];
const invitationsPath = "/api/me/invitations";
const clockHeader = { "x-mahamm-test-now": SEED_REFERENCE_ISO };
const routeHeaders = { ...clockHeader, Origin: fixtureOrigin };

async function csrf(request: APIRequestContext) {
  const response = await request.get("/api/auth/csrf");
  if (!response.ok())
    throw new Error("Auth.csrf failed for the isolated persona.");
  const result = (await response.json()) as { csrfToken?: unknown };
  if (typeof result.csrfToken !== "string" || !result.csrfToken)
    throw new Error("Auth.csrf returned no test token.");
  return result.csrfToken;
}

async function signOut(request: APIRequestContext) {
  const response = await request.post("/api/auth/signout", {
    headers: { ...routeHeaders, "X-Auth-Return-Redirect": "1" },
    form: {
      csrfToken: await csrf(request),
      callbackUrl: `${fixtureOrigin}/sign-in`,
    },
  });
  expect(response.status()).toBe(200);
  await expectSignedOut(request);
}

async function expectSignedOut(request: APIRequestContext) {
  const session = await request.get("/api/auth/session");
  expect(session.status()).toBe(200);
  expect(await session.json()).toBeNull();
}

async function expectReplayDenied(
  request: APIRequestContext,
  proof: string,
  origin: string,
) {
  const response = await request.post(
    `/api/auth/callback/${personalPasskeyProviderId}`,
    {
      headers: {
        ...clockHeader,
        Origin: origin,
        "X-Auth-Return-Redirect": "1",
      },
      form: {
        proof,
        csrfToken: await csrf(request),
        callbackUrl: fixtureOrigin,
      },
    },
  );
  const result = (await response.json()) as { url: string };
  expect(new URL(result.url, fixtureOrigin).searchParams.get("error")).toBe(
    "CredentialsSignin",
  );
  await expectSignedOut(request);
}

test.beforeAll(async () => {
  await seedDatabase(database);
});
test.afterAll(async () => {
  await database.$disconnect();
});

for (const { locale, messages, name, viewport } of [
  {
    locale: "en",
    messages: en,
    name: "Personal test member",
    viewport: { width: 1440, height: 1000 },
  },
  {
    locale: "ar",
    messages: ar,
    name: "عضو تجريبي",
    viewport: { width: 375, height: 844 },
  },
] as const) {
  test(`${locale}: accept a personal invite and use a resident passkey to sign in again`, async ({
    page,
    context,
    browser,
  }) => {
    test.setTimeout(120_000);
    const work = await browser.newContext({ baseURL: fixtureOrigin });
    const email = `${locale}-personal-${randomUUID()}@example.invalid`;
    let invitationId: string | undefined;
    let signInUseId: string | undefined;
    try {
      await signInTaskPersona(work.request, issuer);
      const workBefore = await database.user.findUniqueOrThrow({
        where: { id: issuerId },
        select: { microsoftOid: true, role: true },
      });
      expect(workBefore.microsoftOid).toBeTruthy();
      const issued = await work.request.post(invitationsPath, {
        headers: { ...routeHeaders, [personalInvitationActorHeader]: issuerId },
        data: { email },
      });
      expect(issued.status()).toBe(201);
      expect(issued.headers()["cache-control"]).toContain("no-store");
      const { invitation, token } = issuedPersonalInvitationSchema.parse(
        await issued.json(),
      );
      invitationId = invitation.id;

      await page.setViewportSize(viewport);
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: fixtureOrigin },
      ]);
      await page.setExtraHTTPHeaders({
        ...clockHeader,
        "Accept-Language": locale,
      });
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });

      const inviteDocument = await page.goto(`/invite#token=${token}`, {
        waitUntil: "domcontentloaded",
      });
      expect(inviteDocument?.status()).toBe(200);
      await expect(page).toHaveURL(new URL("/invite", fixtureOrigin).href);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      const copy = messages.PersonalAccess;
      await expect(
        page.getByRole("heading", { name: copy.inviteTitle }),
      ).toBeVisible();
      const registration = { kind: "registration", token, displayName: name };
      const blocked = await context.request.post(personalPasskeyOptionsPath, {
        headers: {
          ...clockHeader,
          Origin: "https://different-origin.example.invalid",
        },
        data: registration,
      });
      expect(blocked.status()).toBe(403);
      expect(blocked.headers()["cache-control"]).toContain("no-store");
      expect(await database.user.count({ where: { email } })).toBe(0);
      expect(
        await database.personalInvitation.findUniqueOrThrow({
          where: { id: invitationId },
          select: { redeemedAt: true, redeemedById: true },
        }),
      ).toEqual({ redeemedAt: null, redeemedById: null });

      await page.locator("#invite-display-name").fill(name);
      await page
        .getByRole("button", { name: copy.createPasskey })
        .press("Enter");
      await expect(page).toHaveURL(new URL("/welcome", fixtureOrigin).href, {
        timeout: 30_000,
      });
      const user = await database.user.findUniqueOrThrow({
        where: { email },
        select: {
          id: true,
          role: true,
          microsoftOid: true,
          nameEn: true,
          onboardedAt: true,
        },
      });
      expect(user).toMatchObject({
        role: "MEMBER",
        microsoftOid: null,
        nameEn: name,
        onboardedAt: null,
      });
      expect(
        await database.personalPasskey.count({ where: { userId: user.id } }),
      ).toBe(1);
      expect(
        await database.personalInvitation.findUniqueOrThrow({
          where: { id: invitationId },
          select: { redeemedById: true },
        }),
      ).toEqual({ redeemedById: user.id });
      const skip = page.locator("#welcome-skip");
      await expect(skip).toBeEnabled();
      const [onboarding] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === "/api/me/onboarding" &&
            response.request().method() === "POST",
        ),
        skip.press("Enter"),
      ]);
      expect(onboarding.status()).toBe(200);
      await expect(page).toHaveURL(new URL("/", fixtureOrigin).href, {
        timeout: 30_000,
      });
      expect(
        await database.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { onboardedAt: true },
        }),
      ).toMatchObject({ onboardedAt: expect.any(Date) });
      const personalHeaders = {
        ...routeHeaders,
        [personalInvitationActorHeader]: user.id,
      };
      expect(
        (
          await context.request.get(invitationsPath, {
            headers: personalHeaders,
          })
        ).status(),
      ).toBe(403);
      expect(
        (
          await context.request.post(invitationsPath, {
            headers: personalHeaders,
            data: { email: "other@example.invalid" },
          })
        ).status(),
      ).toBe(403);

      await signOut(context.request);
      const consumed = await context.request.post(personalPasskeyOptionsPath, {
        headers: routeHeaders,
        data: registration,
      });
      expect(consumed.status()).toBe(404);
      await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
      const passkey = page.getByRole("button", { name: copy.passkey });
      await expect(passkey).toBeEnabled();
      const [optionsResponse] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === personalPasskeyOptionsPath &&
            response.request().method() === "POST",
        ),
        passkey.press("Enter"),
      ]);
      expect(optionsResponse.status()).toBe(200);
      const { options } = (await optionsResponse.json()) as {
        options: PublicKeyCredentialRequestOptionsJSON;
      };
      expect(options.userVerification).toBe("required");
      signInUseId = createHash("sha256")
        .update(options.challenge)
        .digest("hex");
      const cookie = (await optionsResponse.headerValue("set-cookie"))?.match(
        new RegExp(`(?:^|[, ]+)${personalChallengeCookie}=([^;]+)`),
      )?.[1];
      if (!cookie)
        throw new Error(
          "Passkey options did not set a private challenge cookie.",
        );
      await expect(page).toHaveURL(new URL("/", fixtureOrigin).href, {
        timeout: 30_000,
      });
      const session = await context.request.get("/api/auth/session");
      expect(await session.json()).toMatchObject({
        user: { id: user.id, email, role: "MEMBER" },
      });
      expect(
        await database.personalSignInUse.count({ where: { id: signInUseId } }),
      ).toBe(1);

      await signOut(context.request);
      await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
      // A second authenticator response advances its counter but reuses the exact challenge.
      const replay = await page.evaluate(async (oldOptions) => {
        const credential = await navigator.credentials.get({
          publicKey:
            PublicKeyCredential.parseRequestOptionsFromJSON(oldOptions),
        });
        if (!(credential instanceof PublicKeyCredential))
          throw new Error("Expected a virtual passkey assertion.");
        return JSON.stringify(credential.toJSON());
      }, options);
      await context.addCookies([
        {
          name: personalChallengeCookie,
          value: decodeURIComponent(cookie),
          domain: "localhost",
          path: "/api/auth",
          httpOnly: true,
          sameSite: "Strict",
        },
      ]);
      await expectReplayDenied(
        context.request,
        replay,
        "https://different-origin.example.invalid",
      );
      await expectReplayDenied(context.request, replay, fixtureOrigin);
      expect(
        await database.personalSignInUse.count({ where: { id: signInUseId } }),
      ).toBe(1);

      const workSession = await work.request.get("/api/auth/session");
      expect(await workSession.json()).toMatchObject({
        user: { id: issuerId, role: workBefore.role },
      });
      expect(
        await database.user.findUniqueOrThrow({
          where: { id: issuerId },
          select: { microsoftOid: true, role: true },
        }),
      ).toEqual(workBefore);
      expect(await database.user.count({ where: { email } })).toBe(1);
    } finally {
      if (signInUseId)
        await database.personalSignInUse.deleteMany({
          where: { id: signInUseId },
        });
      if (invitationId)
        await database.personalInvitation.deleteMany({
          where: { id: invitationId },
        });
      await database.personalPasskey.deleteMany({
        where: { user: { is: { email } } },
      });
      await database.user.deleteMany({ where: { email } });
      await work.close();
    }
  });
}
