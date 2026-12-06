import "server-only";
import NextAuth from "next-auth";
import { cookies, headers } from "next/headers";
import { systemClock } from "../../lib/clock";
import { resolvePreferences } from "../../lib/preferences";
import { requestClock } from "../request-clock";
import { verifyPersonalPasskey } from "../services/personal-passkeys";
import { createAuthConfig } from "./config";
import { readAuthEnvironment } from "./environment";
import {
  getActiveIdentity,
  resolveMicrosoftIdentity,
  type SessionIdentity,
} from "./identity";
import { personalChallengeCookie } from "./personal-passkey-challenge";
import { resolveTestPersona } from "./test-personas";

const environment = readAuthEnvironment(process.env);
const database = async () => (await import("../db")).db;

async function devicePreferences() {
  const [jar, requestHeaders] = await Promise.all([cookies(), headers()]);
  return resolvePreferences({
    localeCookie: jar.get("NEXT_LOCALE")?.value,
    themeCookie: jar.get("MAHAMM_THEME")?.value,
    acceptLanguage: requestHeaders.get("accept-language"),
  });
}

export const { handlers, auth, signIn, signOut } = NextAuth(
  createAuthConfig(environment, {
    async resolveMicrosoft(profile) {
      if (!environment.microsoft) return null;
      return resolveMicrosoftIdentity(
        await database(),
        profile,
        environment.microsoft,
        systemClock,
        await devicePreferences(),
      );
    },
    async refreshMicrosoftProfilePhoto(userId, accessToken) {
      const { refreshMicrosoftProfilePhoto } =
        await import("../services/profile-photos");
      await refreshMicrosoftProfilePhoto(
        await database(),
        userId,
        accessToken,
        systemClock,
      );
    },
    async resolvePersonalPasskey(
      proof,
      request,
    ): Promise<SessionIdentity | null> {
      if (!environment.personal || (await auth())?.user.id) return null;
      const jar = await cookies();
      return verifyPersonalPasskey(
        await database(),
        environment.personal,
        jar.get(personalChallengeCookie)?.value,
        proof,
        requestClock(request.headers),
        await devicePreferences(),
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
