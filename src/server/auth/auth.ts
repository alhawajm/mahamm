import "server-only";
import NextAuth from "next-auth";
import { cookies, headers } from "next/headers";
import { systemClock } from "../../lib/clock";
import { resolvePreferences } from "../../lib/preferences";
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
      const [jar, requestHeaders] = await Promise.all([cookies(), headers()]);
      const defaults = resolvePreferences({
        localeCookie: jar.get("NEXT_LOCALE")?.value,
        themeCookie: jar.get("MAHAMM_THEME")?.value,
        acceptLanguage: requestHeaders.get("accept-language"),
      });
      return resolveMicrosoftIdentity(
        await database(),
        profile,
        environment.microsoft,
        systemClock,
        defaults,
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
