import { expect, test } from "vitest";
import {
  isRaedatWorkEmail,
  issuedPersonalInvitationSchema,
  personalInvitationEmailInputSchema,
  personalInvitationListSchema,
  personalInvitationRevokeInputSchema,
  personalInvitationTokenSchema,
} from "../../src/lib/personal-invitations";
import { can, type Actor } from "../../src/server/auth/permissions";

const sampleToken = "a".repeat(42) + "A";

test("accepts only canonical, unpadded 32-byte base64url tokens", () => {
  expect(personalInvitationTokenSchema.parse(sampleToken)).toBe(sampleToken);
  for (const invalid of [
    "a".repeat(43),
    `${sampleToken}=`,
    `${sampleToken}\n`,
    sampleToken.slice(1),
    `+${sampleToken.slice(1)}`,
  ]) {
    expect(personalInvitationTokenSchema.safeParse(invalid).success).toBe(
      false,
    );
  }
});

test("normalizes an address and accepts no issuer or access level from a request", () => {
  expect(
    personalInvitationEmailInputSchema.parse({
      email: " Test@EXAMPLE.INVALID ",
    }),
  ).toEqual({
    email: "test@example.invalid",
  });
  for (const invalid of [
    { email: "no-address" },
    { email: "test@example.invalid", issuedById: "other" },
    { email: "test@example.invalid", role: "ADMIN" },
  ]) {
    expect(personalInvitationEmailInputSchema.safeParse(invalid).success).toBe(
      false,
    );
  }
  expect(
    personalInvitationRevokeInputSchema.parse({ action: "REVOKE" }),
  ).toEqual({
    action: "REVOKE",
  });
  expect(
    personalInvitationRevokeInputSchema.safeParse({ action: "DELETE" }).success,
  ).toBe(false);
});

test.each([
  " New.Team@Raedat.Online ",
  "staff@raedat.bh",
  "staff@division.RAEDAT.ONLINE",
  "staff@team.division.raedat.bh",
])("reserves Raedat work address %j for Microsoft sign-in", (email) => {
  expect(isRaedatWorkEmail(email)).toBe(true);
  expect(personalInvitationEmailInputSchema.safeParse({ email }).success).toBe(
    false,
  );
});

test.each([
  "personal@example.invalid",
  "personal@not-raedat.online",
  "personal@raedat.bh.example.invalid",
])("accepts personal address %j", (email) => {
  expect(isRaedatWorkEmail(email)).toBe(false);
  expect(personalInvitationEmailInputSchema.parse({ email })).toEqual({
    email,
  });
});

test("a valid work-bound actor of any role can issue; personal accounts cannot", () => {
  const work = { id: "staff-id", microsoftOid: "immutable-work-id" };
  for (const role of ["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const) {
    const actor: Actor = { id: work.id, active: true, role };
    expect(can(actor, "invitation.issue", work)).toBe(true);
    expect(can(actor, "invitation.issue", { ...work, id: "other" })).toBe(
      false,
    );
    expect(
      can(actor, "invitation.issue", { ...work, microsoftOid: null }),
    ).toBe(false);
    expect(can({ ...actor, active: false }, "invitation.issue", work)).toBe(
      false,
    );
  }
});

test("only the issue response can contain the token and neither DTO exposes the hash", () => {
  const invitation = {
    id: "invite-id",
    email: "test@example.invalid",
    createdAt: "2026-10-28T07:00:00.000Z",
    expiresAt: "2026-11-04T07:00:00.000Z",
    state: "PENDING",
  };
  expect(
    issuedPersonalInvitationSchema.parse({ invitation, token: sampleToken }),
  ).toEqual({
    invitation,
    token: sampleToken,
  });
  expect(
    personalInvitationListSchema.safeParse({
      invitations: [{ ...invitation, token: sampleToken }],
    }).success,
  ).toBe(false);
  const historical = { ...invitation, email: "former-invite@raedat.online" };
  expect(
    personalInvitationListSchema.parse({ invitations: [historical] }),
  ).toEqual({
    invitations: [historical],
  });
  expect(
    issuedPersonalInvitationSchema.safeParse({
      invitation: { ...invitation, tokenHash: "hash" },
      token: sampleToken,
    }).success,
  ).toBe(false);
});
