import { z } from "zod";
import { taskIdentifierSchema } from "./tasks";

export const personalInvitationActorHeader = "x-mahamm-invitation-actor";
export const personalInvitationTokenSchema = z
  .string()
  .length(43)
  .regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);

const invitationEmail = z.string().trim().max(254).email().toLowerCase();
const raedatWorkDomains = ["raedat.online", "raedat.bh"] as const;

export function isRaedatWorkEmail(email: string): boolean {
  const address = email.trim().toLowerCase();
  const separator = address.lastIndexOf("@");
  if (separator < 1) return false;
  const domain = address.slice(separator + 1);
  return raedatWorkDomains.some(
    (workDomain) => domain === workDomain || domain.endsWith(`.${workDomain}`),
  );
}

export const personalInvitationEmailInputSchema = z.strictObject({
  email: invitationEmail.refine((email) => !isRaedatWorkEmail(email)),
});

export const personalInvitationRevokeInputSchema = z.strictObject({
  action: z.literal("REVOKE"),
});

export const personalInvitationSchema = z.strictObject({
  id: taskIdentifierSchema,
  email: invitationEmail,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  state: z.enum(["PENDING", "JOINED", "EXPIRED", "REVOKED"]),
});
export const personalInvitationListSchema = z.strictObject({
  invitations: z.array(personalInvitationSchema),
});
export const issuedPersonalInvitationSchema = z.strictObject({
  invitation: personalInvitationSchema,
  token: personalInvitationTokenSchema,
});

export type PersonalInvitation = z.infer<typeof personalInvitationSchema>;
export type PersonalInvitationList = z.infer<
  typeof personalInvitationListSchema
>;
export type PersonalInvitationEmailInput = z.infer<
  typeof personalInvitationEmailInputSchema
>;
export type IssuedPersonalInvitation = z.infer<
  typeof issuedPersonalInvitationSchema
>;
