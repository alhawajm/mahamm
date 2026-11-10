import "server-only";
import NextAuth from "next-auth";
import { systemClock } from "../../lib/clock";
import { createAuthConfig } from "./config";
import { readAuthEnvironment } from "./environment";
import { getActiveIdentity, resolveMicrosoftIdentity } from "./identity";
import { resolveTestPersona } from "./test-personas";

const environment = readAuthEnvironment(process.env);
const database = async () => (await import("../db")).db;

export const { handlers, auth, signIn, signOut } = NextAuth(
  createAuthConfig(environment, {
    async resolveMicrosoft(profile) {
      if (!environment.microsoft) return null;
      return resolveMicrosoftIdentity(
        await database(),
        profile,
        environment.microsoft,
        systemClock,
      );
    },
    async getActiveIdentity(id) {
      return getActiveIdentity(await database(), id);
    },
    async resolveTestPersona(persona) {
      return resolveTestPersona(await database(), persona);
    },
  }),
);

/** Permission callers receive a current DB actor rather than trusting JWT roles. */
export async function getActor() {
  const session = await auth();
  return session?.user.id
    ? getActiveIdentity(await database(), session.user.id)
    : null;
}
