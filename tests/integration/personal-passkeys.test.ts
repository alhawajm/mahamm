import { createHash } from "node:crypto";
import {
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import {
  hashPersonalInvitationToken,
  issuePersonalInvitation,
  revokeOwnPersonalInvitation,
} from "../../src/server/services/personal-invitations";
import {
  preparePersonalPasskey,
  verifyPersonalPasskey,
} from "../../src/server/services/personal-passkeys";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

vi.mock("@simplewebauthn/server", { spy: true });

const fixtures = taskFixtures("personal-passkeys");
const { database, prefix } = fixtures;
const email = `${prefix}@example.invalid`;
const config = {
  origin: "https://mahamm.example.invalid",
  rpId: "mahamm.example.invalid",
  secret: "synthetic-test-signing-key",
};
const defaults = { locale: "ar", theme: "DARK" } as const;
const keyId = Buffer.from(email).toString("base64url");
const useIds = new Set<string>();
let actors: TaskActors;

const proof = {
  type: "public-key",
  id: keyId,
  rawId: keyId,
  clientExtensionResults: {},
};
const registrationProof = JSON.stringify({
  ...proof,
  response: {
    clientDataJSON: "e30",
    attestationObject: "e30",
    transports: ["internal"],
  },
});

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
  vi.mocked(verifyRegistrationResponse).mockResolvedValue({
    verified: true,
    registrationInfo: {
      fmt: "none",
      aaguid: "00000000-0000-0000-0000-000000000000",
      credential: {
        id: keyId,
        publicKey: Uint8Array.of(1),
        counter: 0,
        transports: ["internal"],
      },
      credentialType: "public-key",
      attestationObject: Uint8Array.of(1),
      userVerified: true,
      credentialDeviceType: "multiDevice",
      credentialBackedUp: true,
      origin: config.origin,
      rpID: config.rpId,
    },
  });
  vi.mocked(verifyAuthenticationResponse).mockResolvedValue({
    verified: true,
    authenticationInfo: {
      credentialID: keyId,
      newCounter: 0,
      userVerified: true,
      credentialDeviceType: "multiDevice",
      credentialBackedUp: true,
      origin: config.origin,
      rpID: config.rpId,
    },
  });
});
afterEach(async () => {
  vi.resetAllMocks();
  await database.personalSignInUse.deleteMany({
    where: { id: { in: [...useIds] } },
  });
  useIds.clear();
  await database.personalInvitation.deleteMany({
    where: { issuedById: { startsWith: prefix } },
  });
  await database.personalPasskey.deleteMany({ where: { id: keyId } });
  await database.user.deleteMany({ where: { email } });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

function prepareRegistration(token: string) {
  return preparePersonalPasskey(
    database,
    { kind: "registration", token, displayName: "Invitee" },
    config,
    clock,
  );
}

function verify(cookie: string | undefined, response: unknown, when = clock) {
  return verifyPersonalPasskey(
    database,
    config,
    cookie,
    response,
    when,
    defaults,
  );
}

test("rejects enrollment from an outstanding link that targeted a Raedat work mailbox", async () => {
  const token = Buffer.alloc(32, 7).toString("base64url");
  const workEmail = `${prefix}@raedat.online`;
  await database.personalInvitation.create({
    data: {
      email: workEmail,
      tokenHash: hashPersonalInvitationToken(token),
      issuedById: actors.owner.id,
      createdAt: instant,
      expiresAt: new Date(instant.getTime() + 600_000),
    },
  });
  await expect(prepareRegistration(token)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  expect(
    await database.user.findUnique({ where: { email: workEmail } }),
  ).toBeNull();
});

test("claims the invitation and binds just one new Member, even with overlapping proofs", async () => {
  const link = await issuePersonalInvitation(
    database,
    actors.owner,
    { email },
    clock,
  );
  const [first, second] = await Promise.all([
    prepareRegistration(link.token),
    prepareRegistration(link.token),
  ]);
  expect(first.options).toMatchObject({
    rp: { id: config.rpId },
    user: { name: email, displayName: "Invitee" },
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
  const completed = (
    await Promise.all([
      verify(first.proofCookie, registrationProof),
      verify(second.proofCookie, registrationProof),
    ])
  ).filter((identity) => identity !== null);
  expect(completed).toEqual([
    expect.objectContaining({ email, role: "MEMBER", ...defaults }),
  ]);
  expect(
    await database.user.findUnique({
      where: { email },
      select: { microsoftOid: true },
    }),
  ).toEqual({ microsoftOid: null });
  expect(await database.personalPasskey.count({ where: { id: keyId } })).toBe(
    1,
  );
  expect(
    await database.personalInvitation.findUnique({
      where: { id: link.invitation.id },
    }),
  ).toMatchObject({ redeemedAt: instant, redeemedById: completed[0].id });
  await expect(prepareRegistration(link.token)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
});

test("rechecks revocation, expiry and the work account after the device ceremony starts", async () => {
  const link = await issuePersonalInvitation(
    database,
    actors.owner,
    { email },
    clock,
  );
  const { proofCookie } = await prepareRegistration(link.token);
  const expired = fixedClock(new Date(instant.getTime() + 300_000));
  await expect(
    verify(proofCookie, registrationProof, expired),
  ).resolves.toBeNull();
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  await expect(verify(proofCookie, registrationProof)).resolves.toBeNull();
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: true },
  });
  await revokeOwnPersonalInvitation(
    database,
    actors.owner,
    link.invitation.id,
    clock,
  );
  await expect(verify(proofCookie, registrationProof)).resolves.toBeNull();
  await expect(prepareRegistration(link.token)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  expect(await database.user.findUnique({ where: { email } })).toBeNull();
});

test("uses a returning proof only once even when a synced key reports a zero counter", async () => {
  const link = await issuePersonalInvitation(
    database,
    actors.owner,
    { email },
    clock,
  );
  const setup = await prepareRegistration(link.token);
  const member = await verify(setup.proofCookie, registrationProof);
  const { userHandle } = await database.personalPasskey.findUniqueOrThrow({
    where: { id: keyId },
  });
  const prepared = await preparePersonalPasskey(
    database,
    { kind: "sign-in" },
    config,
    clock,
  );
  useIds.add(
    createHash("sha256").update(prepared.options.challenge).digest("hex"),
  );
  const response = {
    clientDataJSON: "e30",
    authenticatorData: "e30",
    signature: "e30",
    userHandle,
  };
  const assertionProof = JSON.stringify({ ...proof, response });
  await expect(verify(undefined, assertionProof)).resolves.toBeNull();
  await expect(verify(prepared.proofCookie, "bad-json")).resolves.toBeNull();
  await expect(
    verify(
      prepared.proofCookie,
      JSON.stringify({
        ...proof,
        response: { ...response, userHandle: "mismatch" },
      }),
    ),
  ).resolves.toBeNull();
  await expect(verify(prepared.proofCookie, assertionProof)).resolves.toEqual(
    member,
  );
  await expect(
    verify(prepared.proofCookie, assertionProof),
  ).resolves.toBeNull();

  const next = await preparePersonalPasskey(
    database,
    { kind: "sign-in" },
    config,
    clock,
  );
  await database.user.update({ where: { email }, data: { active: false } });
  await expect(verify(next.proofCookie, assertionProof)).resolves.toBeNull();
});
