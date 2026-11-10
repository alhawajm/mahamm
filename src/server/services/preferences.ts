import { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  preferencesPatchSchema,
  type Preferences,
} from "../../lib/preferences";
import { can, type Actor } from "../auth/permissions";

export type PreferencesErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "CONFLICT"
  | "UNAVAILABLE";

export class PreferencesError extends Error {
  constructor(readonly code: PreferencesErrorCode) {
    super(code);
    this.name = "PreferencesError";
  }
}

export type PreferencesDatabase = Pick<Prisma.TransactionClient, "user">;

/** The caller supplies a current server actor; no client-selected target exists. */
export async function updateOwnPreferences(
  database: PreferencesDatabase,
  actor: Actor | null | undefined,
  input: unknown,
  clock: Clock,
): Promise<Preferences> {
  if (!actor) throw new PreferencesError("UNAUTHENTICATED");
  if (!can(actor, "preferences.update", { userId: actor.id }))
    throw new PreferencesError("FORBIDDEN");
  const patch = preferencesPatchSchema.safeParse(input);
  if (!patch.success) throw new PreferencesError("INVALID_INPUT");
  const instant = clock.now();
  if (!(instant instanceof Date) || !Number.isFinite(instant.getTime()))
    throw new RangeError("Preference updates require a valid clock instant.");

  try {
    return await database.user.update({
      where: { id: actor.id, active: true },
      data: {
        ...(patch.data.locale !== undefined
          ? { locale: patch.data.locale }
          : {}),
        ...(patch.data.theme !== undefined ? { theme: patch.data.theme } : {}),
        updatedAt: instant,
      },
      select: { locale: true, theme: true },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    )
      throw new PreferencesError("CONFLICT");
    throw error;
  }
}
