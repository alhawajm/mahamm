import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getActor } from "./auth/auth";
import type { SessionIdentity } from "./auth/identity";
import { getOwnOnboarding, OnboardingError } from "./services/onboarding";
import { readShellData, type ShellData } from "./services/shell";

export interface EntryContext {
  readonly actor: SessionIdentity | null;
  readonly onboardedAt: Date | null;
  readonly shell: ShellData | null;
}

const anonymous: EntryContext = { actor: null, onboardedAt: null, shell: null };

/** Request-only memoization; neither identities nor shell counts are shared. */
export const getEntryContext = cache(async (): Promise<EntryContext> => {
  const jar = await cookies();
  const hasSession = jar
    .getAll()
    .some(({ name }) =>
      /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/.test(name),
    );
  if (!hasSession || !process.env.AUTH_SECRET?.trim()) return anonymous;
  const actor = await getActor();
  if (!actor) return anonymous;
  const { db } = await import("./db");
  try {
    const { onboardedAt } = await getOwnOnboarding(db, actor);
    const shell = onboardedAt ? await readShellData(db, actor) : null;
    return { actor, onboardedAt, shell };
  } catch (error) {
    // An account can be deactivated between auth resolution and the state read.
    if (error instanceof OnboardingError && error.code === "CONFLICT")
      return anonymous;
    throw error;
  }
});

/** Pages guard themselves too: layouts and their children may render concurrently. */
export async function requireCompletedEntry() {
  const entry = await getEntryContext();
  if (!entry.actor) redirect("/sign-in");
  if (!entry.onboardedAt) redirect("/welcome");
  if (!entry.shell)
    throw new Error("Completed entry requires a shell summary.");
  return {
    actor: entry.actor,
    onboardedAt: entry.onboardedAt,
    shell: entry.shell,
  };
}
