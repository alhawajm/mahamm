import type { Prisma } from "../../generated/prisma/client";
import { getActiveIdentity } from "./identity";

const personas = new Set([
  "hassan",
  "yousif",
  "mohamed",
  "ali",
  "noor",
  "layla",
  "sara",
  "huda",
  "omar",
]);

/** No caller-supplied ID, role, email or profile can authorize a real account. */
export async function resolveTestPersona(
  database: Pick<Prisma.TransactionClient, "user">,
  persona: unknown,
) {
  if (typeof persona !== "string" || !personas.has(persona)) return null;
  const identity = await getActiveIdentity(database, `seed-user-${persona}`);
  return identity?.email === `${persona}@seed.mahamm.invalid` ? identity : null;
}
