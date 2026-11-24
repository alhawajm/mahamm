import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client";
import { isRaedatWorkEmail } from "../../lib/personal-invitations";

const workEmail = z.string().trim().max(254).email().refine(isRaedatWorkEmail);

export function problemReportMailto(emails: readonly string[]): string | null {
  const recipients = emails.flatMap((email) => {
    const parsed = workEmail.safeParse(email);
    return parsed.success ? [parsed.data] : [];
  });
  if (recipients.length !== 1) return null;

  const [mailbox, domain] = recipients[0].split("@");
  return `mailto:${encodeURIComponent(mailbox)}@${domain}`;
}

export async function getProblemReportMailto(db: Pick<PrismaClient, "user">) {
  const admins = await db.user.findMany({
    where: { active: true, role: "ADMIN", microsoftOid: { not: null } },
    select: { email: true },
  });
  return problemReportMailto(admins.map(({ email }) => email));
}
