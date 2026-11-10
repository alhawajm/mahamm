import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { resolvePreferences } from "../lib/preferences";
import { getActor } from "./auth/auth";

/** React cache is request-scoped; never share one person's preferences globally. */
export const getPresentation = cache(async () => {
  const [jar, requestHeaders] = await Promise.all([cookies(), headers()]);
  const hasSession = jar
    .getAll()
    .some(({ name }) =>
      /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(name),
    );
  // Anonymous rendering and fresh-clone builds need no auth credentials or DB.
  const actor =
    hasSession && process.env.AUTH_SECRET?.trim() ? await getActor() : null;
  return {
    preferences: resolvePreferences({
      profile: actor,
      localeCookie: jar.get("NEXT_LOCALE")?.value,
      themeCookie: jar.get("MAHAMM_THEME")?.value,
      acceptLanguage: requestHeaders.get("accept-language"),
    }),
    authenticated: actor !== null,
  };
});
