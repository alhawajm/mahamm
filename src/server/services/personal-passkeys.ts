import { createHash, randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { isRaedatWorkEmail } from "../../lib/personal-invitations";
import type { PersonalPasskeyRequest } from "../../lib/personal-passkeys";
import type { Preferences } from "../../lib/preferences";
import type { PersonalAccessEnvironment } from "../auth/environment";
import { getActiveIdentity } from "../auth/identity";
import {
  personalChallengeLifetimeSeconds,
  readPersonalChallenge,
  sealPersonalChallenge,
  type PersonalPasskeyChallenge,
} from "../auth/personal-passkey-challenge";
import { hashPersonalInvitationToken } from "./personal-invitations";
import {
  TaskError,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const encoded = z
  .string()
  .min(1)
  .max(24_000)
  .regex(/^[A-Za-z0-9_-]+$/u);
const envelope = {
  type: z.literal("public-key"),
  id: encoded,
  rawId: encoded,
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  clientExtensionResults: z.looseObject({}),
};
const registration = z.object({
  ...envelope,
  response: z.object({
    clientDataJSON: encoded,
    attestationObject: encoded,
    transports: z.array(z.string().max(32)).max(12).optional(),
  }),
});
const assertion = z.object({
  ...envelope,
  response: z.object({
    clientDataJSON: encoded,
    authenticatorData: encoded,
    signature: encoded,
    userHandle: encoded,
  }),
});

async function availableInvite(
  transaction: Prisma.TransactionClient,
  key: { id: string } | { tokenHash: string },
  now: Date,
) {
  const invite = await transaction.personalInvitation.findFirst({
    where: {
      ...key,
      expiresAt: { gt: now },
      revokedAt: null,
      redeemedAt: null,
      issuedBy: { is: { active: true, microsoftOid: { not: null } } },
    },
    select: { id: true, email: true },
  });
  if (!invite || isRaedatWorkEmail(invite.email)) return null;
  const alreadyJoined = await transaction.user.findFirst({
    where: { email: { equals: invite.email, mode: "insensitive" } },
    select: { id: true },
  });
  return alreadyJoined ? null : invite;
}

export async function preparePersonalPasskey(
  database: TaskDatabase,
  input: PersonalPasskeyRequest,
  config: PersonalAccessEnvironment,
  clock: Clock,
) {
  const now = taskInstant(clock);
  const expiresAt = now.getTime() + personalChallengeLifetimeSeconds * 1000;
  // Stateless options keep anonymous browser requests from writing to PostgreSQL.
  if (input.kind === "sign-in") {
    const options = await generateAuthenticationOptions({
      rpID: config.rpId,
      userVerification: "required",
    });
    return {
      options,
      proofCookie: sealPersonalChallenge(
        { kind: input.kind, challenge: options.challenge, expiresAt },
        config.secret,
      ),
    };
  }

  const invite = await taskTransaction(database, (transaction) =>
    availableInvite(
      transaction,
      { tokenHash: hashPersonalInvitationToken(input.token) },
      now,
    ),
  );
  if (!invite) throw new TaskError("NOT_FOUND");
  const options = await generateRegistrationOptions({
    rpName: "Mahamm",
    rpID: config.rpId,
    userID: Uint8Array.from(randomBytes(32)),
    userName: invite.email,
    userDisplayName: input.displayName,
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
  return {
    options,
    proofCookie: sealPersonalChallenge(
      {
        kind: input.kind,
        challenge: options.challenge,
        inviteId: invite.id,
        userHandle: options.user.id,
        displayName: input.displayName,
        expiresAt,
      },
      config.secret,
    ),
  };
}

async function registerPasskey(
  database: TaskDatabase,
  challenge: Extract<PersonalPasskeyChallenge, { kind: "registration" }>,
  result: unknown,
  config: PersonalAccessEnvironment,
  clock: Clock,
  defaults: Preferences,
) {
  const response = registration.safeParse(result);
  if (!response.success || response.data.rawId !== response.data.id)
    return null;
  const verification = await verifyRegistrationResponse({
    response: response.data,
    expectedChallenge: challenge.challenge,
    expectedOrigin: config.origin,
    expectedRPID: config.rpId,
    requireUserVerification: true,
  });
  const key = verification.registrationInfo?.credential;
  if (!verification.verified || !key) return null;

  return taskTransaction(database, async (transaction) => {
    const now = taskInstant(clock);
    if (now.getTime() >= challenge.expiresAt) return null;
    const invite = await availableInvite(
      transaction,
      { id: challenge.inviteId },
      now,
    );
    if (!invite) return null;
    const user = await transaction.user.create({
      data: {
        email: invite.email,
        nameEn: challenge.displayName,
        role: "MEMBER",
        locale: defaults.locale,
        theme: defaults.theme,
        createdAt: now,
        updatedAt: now,
      },
      select: { id: true },
    });
    await transaction.personalPasskey.create({
      data: {
        id: key.id,
        userId: user.id,
        userHandle: challenge.userHandle,
        publicKey: Uint8Array.from(key.publicKey),
        counter: BigInt(key.counter),
        transports: key.transports ?? [],
        createdAt: now,
      },
    });
    const redeemed = await transaction.personalInvitation.updateMany({
      where: {
        id: invite.id,
        revokedAt: null,
        redeemedAt: null,
        expiresAt: { gt: now },
      },
      data: { redeemedAt: now, redeemedById: user.id },
    });
    if (!redeemed.count) throw new TaskError("CONFLICT");
    return getActiveIdentity(transaction, user.id);
  });
}

async function authenticatePasskey(
  database: TaskDatabase,
  challenge: Extract<PersonalPasskeyChallenge, { kind: "sign-in" }>,
  result: unknown,
  config: PersonalAccessEnvironment,
  clock: Clock,
) {
  const response = assertion.safeParse(result);
  if (!response.success || response.data.rawId !== response.data.id)
    return null;

  return taskTransaction(database, async (transaction) => {
    const now = taskInstant(clock);
    if (now.getTime() >= challenge.expiresAt) return null;
    const key = await transaction.personalPasskey.findFirst({
      where: {
        id: response.data.id,
        userHandle: response.data.response.userHandle,
        user: { is: { active: true, microsoftOid: null } },
      },
    });
    if (!key) return null;
    const verification = await verifyAuthenticationResponse({
      response: response.data,
      expectedChallenge: challenge.challenge,
      expectedOrigin: config.origin,
      expectedRPID: config.rpId,
      requireUserVerification: true,
      credential: {
        id: key.id,
        publicKey: key.publicKey,
        counter: Number(key.counter),
        transports: key.transports,
      },
    });
    if (!verification.verified) return null;

    const id = createHash("sha256").update(challenge.challenge).digest("hex");
    const used = await transaction.personalSignInUse.createMany({
      data: [{ id, expiresAt: new Date(challenge.expiresAt) }],
      skipDuplicates: true,
    });
    if (!used.count) return null;
    await transaction.personalPasskey.update({
      where: { id: key.id },
      data: { counter: BigInt(verification.authenticationInfo.newCounter) },
    });
    await transaction.personalSignInUse.deleteMany({
      where: { expiresAt: { lte: now } },
    });
    return getActiveIdentity(transaction, key.userId);
  });
}

export async function verifyPersonalPasskey(
  database: TaskDatabase,
  config: PersonalAccessEnvironment,
  cookie: string | undefined,
  proof: unknown,
  clock: Clock,
  defaults: Preferences,
) {
  const challenge = readPersonalChallenge(
    cookie,
    config.secret,
    taskInstant(clock),
  );
  if (!challenge || typeof proof !== "string" || proof.length > 48_000)
    return null;
  try {
    const parsed: unknown = JSON.parse(proof);
    return await (challenge.kind === "registration"
      ? registerPasskey(database, challenge, parsed, config, clock, defaults)
      : authenticatePasskey(database, challenge, parsed, config, clock));
  } catch {
    // Passkey and database failures can include identity or credential details.
    return null;
  }
}
