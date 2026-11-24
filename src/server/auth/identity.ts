import { z } from "zod";

import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { isRaedatWorkEmail } from "../../lib/personal-invitations";
import type { Preferences } from "../../lib/preferences";

const guidSchema = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
const emailSchema = z
  .string()
  .trim()
  .email()
  .transform((value) => value.toLowerCase());
const microsoftClaimsSchema = z.object({
  iss: z.string(),
  tid: guidSchema,
  oid: guidSchema,
  acct: z.union([z.literal(0), z.literal("0")]),
  email: z.unknown().optional(),
  preferred_username: z.unknown().optional(),
  name: z.unknown().optional(),
});

const identitySelect = {
  id: true,
  email: true,
  nameEn: true,
  nameAr: true,
  role: true,
  active: true,
  locale: true,
  theme: true,
} satisfies Prisma.UserSelect;

export type SessionIdentity = Readonly<
  Prisma.UserGetPayload<{ select: typeof identitySelect }>
>;

export interface IdentityPolicy {
  readonly tenantId: string;
  readonly adminEmails: ReadonlySet<string>;
  readonly adminOids: ReadonlySet<string>;
}

/** Both the application client and an isolated transaction expose this delegate. */
export type IdentityDatabase = Pick<Prisma.TransactionClient, "user">;

function normalizedEmail(value: unknown): string | null {
  const result = emailSchema.safeParse(value);
  return result.success ? result.data : null;
}

/**
 * Called only with ID-token claims already verified by the configured Auth.js
 * OIDC provider. This function checks the application tenant/member policy; it
 * does not decode or verify a JWT supplied directly by a browser.
 */
export async function resolveMicrosoftIdentity(
  database: IdentityDatabase,
  claims: unknown,
  policy: IdentityPolicy,
  clock: Clock,
  defaults: Preferences = { locale: "en", theme: "SYSTEM" },
): Promise<SessionIdentity | null> {
  const tenant = guidSchema.safeParse(policy.tenantId.trim());
  const profile = microsoftClaimsSchema.safeParse(claims);
  if (
    !tenant.success ||
    !profile.success ||
    profile.data.tid !== tenant.data ||
    profile.data.iss !== `https://login.microsoftonline.com/${tenant.data}/v2.0`
  )
    return null;

  const oid = profile.data.oid;
  const existing = await database.user.findUnique({
    where: { microsoftOid: oid },
    select: identitySelect,
  });
  // Sign-in never overwrites local roles, profile preferences or deactivation.
  if (existing) return existing.active ? existing : null;

  const contact = normalizedEmail(profile.data.email);
  const username = normalizedEmail(profile.data.preferred_username);
  const email =
    [contact, username].find((value) => value && isRaedatWorkEmail(value)) ??
    contact ??
    username;
  if (!email) return null;
  const name =
    typeof profile.data.name === "string" ? profile.data.name.trim() : "";
  const emailApproved = [...policy.adminEmails].some(
    (value) => normalizedEmail(value) === email,
  );
  const oidApproved = [...policy.adminOids].some((value) => {
    const result = guidSchema.safeParse(value.trim());
    return result.success && result.data === oid;
  });
  const instant = clock.now();
  if (!(instant instanceof Date) || !Number.isFinite(instant.getTime()))
    throw new RangeError(
      "Identity creation requires a valid injected clock instant.",
    );

  // ON CONFLICT DO NOTHING preserves a concurrent first sign-in and also avoids
  // aborting an outer transaction on an email collision. Identity is never linked
  // by email: only a subsequent lookup of the verified oid may return an account.
  await database.user.createMany({
    data: [
      {
        microsoftOid: oid,
        email,
        nameEn: name || email,
        role: emailApproved && oidApproved ? "ADMIN" : "MEMBER",
        locale: defaults.locale,
        theme: defaults.theme,
        createdAt: instant,
        updatedAt: instant,
      },
    ],
    skipDuplicates: true,
  });
  const created = await database.user.findUnique({
    where: { microsoftOid: oid },
    select: identitySelect,
  });
  return created?.active ? created : null;
}

/** Fresh identity state for every authenticated request; no session-role cache. */
export async function getActiveIdentity(
  database: IdentityDatabase,
  id: string,
): Promise<SessionIdentity | null> {
  if (typeof id !== "string" || !id.trim()) return null;
  const identity = await database.user.findUnique({
    where: { id },
    select: identitySelect,
  });
  return identity?.active ? identity : null;
}
