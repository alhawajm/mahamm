import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  personalInvitationEmailInputSchema,
  type IssuedPersonalInvitation,
  type PersonalInvitation,
  type PersonalInvitationEmailInput,
  type PersonalInvitationList,
} from "../../lib/personal-invitations";
import { taskIdentifierSchema } from "../../lib/tasks";
import { can, type Actor } from "../auth/permissions";
import {
  TaskError,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const invitationLifetimeMs = 7 * 24 * 60 * 60 * 1000;

const invitationSelection = {
  id: true,
  email: true,
  createdAt: true,
  expiresAt: true,
  redeemedAt: true,
  revokedAt: true,
} satisfies Prisma.PersonalInvitationSelect;
type InvitationRow = Prisma.PersonalInvitationGetPayload<{
  select: typeof invitationSelection;
}>;

export function hashPersonalInvitationToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

async function verifiedWorkIssuer(
  transaction: Prisma.TransactionClient,
  actor: Actor | null,
) {
  const id = taskIdentifierSchema.safeParse(actor?.id);
  if (!id.success) return null;
  const current = await transaction.user.findUnique({
    where: { id: id.data },
    select: { id: true, role: true, active: true, microsoftOid: true },
  });
  return current && can(current, "invitation.issue", current) ? current : null;
}

export function canIssuePersonalInvitations(
  database: TaskDatabase,
  actor: Actor | null,
) {
  return taskTransaction(database, async (transaction) =>
    Boolean(await verifiedWorkIssuer(transaction, actor)),
  );
}

async function requireIssuer(
  transaction: Prisma.TransactionClient,
  actor: Actor | null,
) {
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  const issuer = await verifiedWorkIssuer(transaction, actor);
  if (!issuer) throw new TaskError("FORBIDDEN");
  return issuer;
}

function invitationDto(row: InvitationRow, now: Date): PersonalInvitation {
  let state: PersonalInvitation["state"] = "PENDING";
  if (row.redeemedAt) state = "JOINED";
  else if (row.revokedAt) state = "REVOKED";
  else if (row.expiresAt <= now) state = "EXPIRED";
  return {
    id: row.id,
    email: row.email,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    state,
  };
}

export function getOwnPersonalInvitations(
  database: TaskDatabase,
  actor: Actor | null,
  clock: Clock,
): Promise<PersonalInvitationList> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const issuer = await requireIssuer(transaction, actor);
    const rows = await transaction.personalInvitation.findMany({
      where: { issuedById: issuer.id },
      select: invitationSelection,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return { invitations: rows.map((row) => invitationDto(row, now)) };
  });
}

export function issuePersonalInvitation(
  database: TaskDatabase,
  actor: Actor | null,
  input: PersonalInvitationEmailInput,
  clock: Clock,
): Promise<IssuedPersonalInvitation> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const issuer = await requireIssuer(transaction, actor);
    const parsed = personalInvitationEmailInputSchema.safeParse(input);
    if (!parsed.success) throw new TaskError("INVALID_INPUT");
    const { email } = parsed.data;
    if (
      await transaction.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: { id: true },
      })
    ) {
      throw new TaskError("CONFLICT");
    }

    const token = randomBytes(32).toString("base64url");
    const row = await transaction.personalInvitation.create({
      data: {
        email,
        issuedById: issuer.id,
        tokenHash: hashPersonalInvitationToken(token),
        createdAt: now,
        expiresAt: new Date(now.getTime() + invitationLifetimeMs),
      },
      select: invitationSelection,
    });
    return { invitation: invitationDto(row, now), token };
  });
}

export function revokeOwnPersonalInvitation(
  database: TaskDatabase,
  actor: Actor | null,
  invitationId: string,
  clock: Clock,
): Promise<PersonalInvitation> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const issuer = await requireIssuer(transaction, actor);
    const where = { id: invitationId, issuedById: issuer.id };
    const row = await transaction.personalInvitation.findFirst({
      where,
      select: invitationSelection,
    });
    if (!row) throw new TaskError("NOT_FOUND");
    const invitation = invitationDto(row, now);
    if (invitation.state === "REVOKED") return invitation;
    if (invitation.state !== "PENDING") throw new TaskError("CONFLICT");

    const revoked = await transaction.personalInvitation.updateMany({
      where: {
        ...where,
        revokedAt: null,
        redeemedAt: null,
        expiresAt: { gt: now },
      },
      data: { revokedAt: now },
    });
    if (!revoked.count) throw new TaskError("CONFLICT");
    return { ...invitation, state: "REVOKED" };
  });
}
