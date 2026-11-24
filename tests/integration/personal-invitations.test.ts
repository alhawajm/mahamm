import { createHash } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import {
  issuedPersonalInvitationSchema,
  personalInvitationListSchema,
} from "../../src/lib/personal-invitations";
import {
  canIssuePersonalInvitations,
  getOwnPersonalInvitations,
  hashPersonalInvitationToken,
  issuePersonalInvitation,
  revokeOwnPersonalInvitation,
} from "../../src/server/services/personal-invitations";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("personal-invitations");
const { database, prefix } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.personalInvitation.deleteMany({
    where: { issuedById: { startsWith: prefix } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("issues a seven-day link to a normalized address and retains only its hash", async () => {
  const email = `${prefix}@example.invalid`;
  const { invitation, token } = issuedPersonalInvitationSchema.parse(
    await issuePersonalInvitation(
      database,
      actors.owner,
      { email: ` ${email.toUpperCase()} ` },
      clock,
    ),
  );
  expect(invitation).toEqual({
    id: expect.any(String),
    email,
    createdAt: instant.toISOString(),
    expiresAt: "2026-11-04T07:00:00.000Z",
    state: "PENDING",
  });
  expect(Buffer.from(token, "base64url")).toHaveLength(32);
  const stored = await database.personalInvitation.findUniqueOrThrow({
    where: { id: invitation.id },
  });
  expect(stored).toMatchObject({
    email,
    issuedById: actors.owner.id,
    tokenHash: createHash("sha256").update(token).digest("hex"),
    revokedAt: null,
    redeemedAt: null,
    redeemedById: null,
  });
  expect(stored.tokenHash).toBe(hashPersonalInvitationToken(token));
  expect(Object.values(stored)).not.toContain(token);
  const list = personalInvitationListSchema.parse(
    await getOwnPersonalInvitations(database, actors.owner, clock),
  );
  expect(list).toEqual({ invitations: [invitation] });
  await expect(
    getOwnPersonalInvitations(database, actors.admin, clock),
  ).resolves.toEqual({ invitations: [] });
});

test("checks current verified work identity for the issuer and rejects existing account addresses", async () => {
  const email = `${prefix}@example.invalid`;
  await expect(
    canIssuePersonalInvitations(database, actors.owner),
  ).resolves.toBe(true);
  await expect(canIssuePersonalInvitations(database, null)).resolves.toBe(
    false,
  );
  await expect(
    issuePersonalInvitation(database, null, { email }, clock),
  ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  await expect(
    issuePersonalInvitation(
      database,
      actors.owner,
      { email: actors.reviewer.email.toUpperCase() },
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });

  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { active: false, microsoftOid: null },
  });
  await expect(
    issuePersonalInvitation(
      database,
      actors.owner,
      { email: actors.reviewer.email },
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await database.user.update({
    where: { id: actors.admin.id },
    data: { microsoftOid: null },
  });
  await expect(
    canIssuePersonalInvitations(database, actors.admin),
  ).resolves.toBe(false);
  await expect(
    issuePersonalInvitation(database, actors.admin, { email }, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    getOwnPersonalInvitations(database, actors.admin, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });

  const { invitation } = await issuePersonalInvitation(
    database,
    actors.owner,
    { email },
    clock,
  );
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  await expect(
    canIssuePersonalInvitations(database, actors.owner),
  ).resolves.toBe(false);
  await expect(
    revokeOwnPersonalInvitation(database, actors.owner, invitation.id, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

test("rejects unregistered Raedat work addresses before creating a personal invitation", async () => {
  for (const domain of ["raedat.online", "some-team.Raedat.BH"]) {
    const email = `${prefix}@${domain}`;
    expect(
      await database.user.count({
        where: { email: { equals: email, mode: "insensitive" } },
      }),
    ).toBe(0);
    await expect(
      issuePersonalInvitation(database, actors.owner, { email }, clock),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  await expect(
    getOwnPersonalInvitations(database, actors.owner, clock),
  ).resolves.toEqual({ invitations: [] });
});

test("only an issuer can revoke their pending invitation, including when a request is retried", async () => {
  const { invitation } = await issuePersonalInvitation(
    database,
    actors.owner,
    { email: `${prefix}@example.invalid` },
    clock,
  );
  await expect(
    revokeOwnPersonalInvitation(database, actors.admin, invitation.id, clock),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(
    revokeOwnPersonalInvitation(database, actors.owner, "missing", clock),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  const revoked = { ...invitation, state: "REVOKED" };
  await expect(
    revokeOwnPersonalInvitation(database, actors.owner, invitation.id, clock),
  ).resolves.toEqual(revoked);
  const after = fixedClock(new Date("2026-10-29T07:00:00.000Z"));
  await expect(
    revokeOwnPersonalInvitation(database, actors.owner, invitation.id, after),
  ).resolves.toEqual(revoked);
  expect(
    (
      await database.personalInvitation.findUniqueOrThrow({
        where: { id: invitation.id },
      })
    ).revokedAt,
  ).toEqual(instant);
});

test("reaches expiry at the cutoff and preserves joined state", async () => {
  const expired = await issuePersonalInvitation(
    database,
    actors.owner,
    { email: `${prefix}-expired@example.invalid` },
    clock,
  );
  const boundary = fixedClock(new Date(expired.invitation.expiresAt));
  await expect(
    revokeOwnPersonalInvitation(
      database,
      actors.owner,
      expired.invitation.id,
      boundary,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const joined = await issuePersonalInvitation(
    database,
    actors.owner,
    { email: `${prefix}-accepted@example.invalid` },
    clock,
  );
  await database.personalInvitation.update({
    where: { id: joined.invitation.id },
    data: { redeemedAt: instant, redeemedById: actors.reviewer.id },
  });
  await expect(
    revokeOwnPersonalInvitation(
      database,
      actors.owner,
      joined.invitation.id,
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const { invitations } = await getOwnPersonalInvitations(
    database,
    actors.owner,
    boundary,
  );
  expect(invitations).toEqual(
    expect.arrayContaining([
      { ...expired.invitation, state: "EXPIRED" },
      { ...joined.invitation, state: "JOINED" },
    ]),
  );
});
