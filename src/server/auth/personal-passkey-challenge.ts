import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { personalDisplayNameSchema } from "../../lib/personal-passkeys";
import { taskIdentifierSchema } from "../../lib/tasks";

export const personalChallengeCookie = "mahamm-personal-passkey";
export const personalChallengeLifetimeSeconds = 300;

const randomIdentifier = z
  .string()
  .length(43)
  .regex(/^[A-Za-z0-9_-]+$/u);
const challengeBase = {
  challenge: randomIdentifier,
  expiresAt: z.number().int().positive(),
};
const challengeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("sign-in"), ...challengeBase }),
  z.strictObject({
    kind: z.literal("registration"),
    ...challengeBase,
    inviteId: taskIdentifierSchema,
    userHandle: randomIdentifier,
    displayName: personalDisplayNameSchema,
  }),
]);

export type PersonalPasskeyChallenge = z.infer<typeof challengeSchema>;

function digest(encoded: string, secret: string) {
  return createHmac("sha256", secret)
    .update("mahamm-personal-passkey-v1:")
    .update(encoded)
    .digest();
}

export function sealPersonalChallenge(
  value: PersonalPasskeyChallenge,
  secret: string,
) {
  const encoded = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encoded}.${digest(encoded, secret).toString("base64url")}`;
}

export function readPersonalChallenge(
  value: string | undefined,
  secret: string,
  now: Date,
) {
  const parts = value && value.length <= 2048 ? value.split(".") : [];
  const [encoded, signature] = parts;
  if (
    parts.length !== 2 ||
    !/^[A-Za-z0-9_-]+$/u.test(encoded) ||
    !randomIdentifier.safeParse(signature).success
  )
    return null;

  const bytes = Buffer.from(signature, "base64url");
  const expected = digest(encoded, secret);
  if (bytes.length !== expected.length || !timingSafeEqual(bytes, expected))
    return null;

  try {
    const parsed = challengeSchema.safeParse(
      JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")),
    );
    return parsed.success && parsed.data.expiresAt > now.getTime()
      ? parsed.data
      : null;
  } catch {
    return null;
  }
}
