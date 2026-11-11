import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { can, type Actor } from "../auth/permissions";

export const onboardingInputSchema = z.object({}).strict();
export type OnboardingDatabase = Pick<Prisma.TransactionClient, "user">;
export type OnboardingErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "CONFLICT"
  | "UNAVAILABLE";

export class OnboardingError extends Error {
  constructor(readonly code: OnboardingErrorCode) {
    super(code);
    this.name = "OnboardingError";
  }
}

function requireSelf(actor: Actor | null | undefined): asserts actor is Actor {
  if (!actor) throw new OnboardingError("UNAUTHENTICATED");
  // Welcome completes the same self-owned preference setup; it grants no role.
  if (!can(actor, "preferences.update", { userId: actor.id }))
    throw new OnboardingError("FORBIDDEN");
}

export async function getOwnOnboarding(
  database: OnboardingDatabase,
  actor: Actor | null | undefined,
): Promise<{ onboardedAt: Date | null }> {
  requireSelf(actor);
  const state = await database.user.findUnique({
    where: { id: actor.id, active: true },
    select: { onboardedAt: true },
  });
  if (!state) throw new OnboardingError("CONFLICT");
  return state;
}

/** Finish and Skip share an idempotent marker; saved preferences stay intact. */
export async function completeOwnOnboarding(
  database: OnboardingDatabase,
  actor: Actor | null | undefined,
  input: unknown,
  clock: Clock,
): Promise<{ onboardedAt: Date }> {
  requireSelf(actor);
  if (!onboardingInputSchema.safeParse(input).success)
    throw new OnboardingError("INVALID_INPUT");
  const instant = clock.now();
  if (!(instant instanceof Date) || !Number.isFinite(instant.getTime()))
    throw new RangeError(
      "Onboarding completion requires a valid clock instant.",
    );

  await database.user.updateMany({
    where: { id: actor.id, active: true, onboardedAt: null },
    data: { onboardedAt: instant, updatedAt: instant },
  });
  const state = await getOwnOnboarding(database, actor);
  if (!state.onboardedAt) throw new OnboardingError("CONFLICT");
  return { onboardedAt: state.onboardedAt };
}
