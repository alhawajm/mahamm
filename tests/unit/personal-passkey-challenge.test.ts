import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import {
  personalChallengeLifetimeSeconds,
  readPersonalChallenge,
  sealPersonalChallenge,
  type PersonalPasskeyChallenge,
} from "../../src/server/auth/personal-passkey-challenge";

const secret = "isolated-passkey-challenge-test";
const now = new Date("2026-10-28T07:00:00.000Z");
const signIn = {
  kind: "sign-in",
  challenge: Buffer.alloc(32, 3).toString("base64url"),
  expiresAt: now.getTime() + personalChallengeLifetimeSeconds * 1000,
} as const satisfies PersonalPasskeyChallenge;

test.each([
  signIn,
  {
    ...signIn,
    kind: "registration",
    displayName: "اسم تجريبي",
    inviteId: "test-invitation",
    userHandle: Buffer.alloc(32, 4).toString("base64url"),
  },
] satisfies PersonalPasskeyChallenge[])(
  "seals and reads $kind context",
  (challenge) => {
    const cookie = sealPersonalChallenge(challenge, secret);
    expect(readPersonalChallenge(cookie, secret, now)).toEqual(challenge);
    expect(
      readPersonalChallenge(cookie, secret, new Date(challenge.expiresAt - 1)),
    ).toEqual(challenge);
    expect(
      readPersonalChallenge(cookie, secret, new Date(challenge.expiresAt)),
    ).toBeNull();
  },
);

test("rejects wrong secrets, altered payloads and malformed cookie envelopes", () => {
  const cookie = sealPersonalChallenge(signIn, secret);
  const [encoded, signature] = cookie.split(".");
  const replacement = encoded[0] === "A" ? "B" : "A";
  for (const candidate of [
    undefined,
    "",
    "A".repeat(2049),
    `.${signature}`,
    `${encoded}.${"A".repeat(42)}`,
    `${encoded}.${signature}.*`,
    `${replacement}${encoded.slice(1)}.${signature}`,
  ]) {
    expect(readPersonalChallenge(candidate, secret, now)).toBeNull();
  }
  expect(readPersonalChallenge(cookie, "different-secret", now)).toBeNull();
});

test("rejects corrupt or unrecognized payloads even with a valid HMAC", () => {
  const signedInvalid = sealPersonalChallenge(
    { ...signIn, role: "ADMIN" } as PersonalPasskeyChallenge,
    secret,
  );
  expect(readPersonalChallenge(signedInvalid, secret, now)).toBeNull();

  const encoded = Buffer.from("{").toString("base64url");
  const signature = createHmac("sha256", secret)
    .update("mahamm-personal-passkey-v1:")
    .update(encoded)
    .digest("base64url");
  expect(
    readPersonalChallenge(`${encoded}.${signature}`, secret, now),
  ).toBeNull();
});
