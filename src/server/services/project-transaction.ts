import { Prisma, type PrismaClient } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { projectIdentifierSchema } from "../../lib/projects";
import { can, type Actor } from "../auth/permissions";

export type ProjectDatabase = Pick<PrismaClient, "$transaction">;
export type ProjectErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNAVAILABLE";
export class ProjectError extends Error {
  constructor(readonly code: ProjectErrorCode) {
    super(code);
    this.name = "ProjectError";
  }
}

/** Retry the complete decision, including fresh authorization and reference reads. */
export async function projectTransaction<T>(
  database: ProjectDatabase,
  work: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await database.$transaction(work, {
        isolationLevel: "Serializable",
        timeout: 15_000,
      });
    } catch (error) {
      if (error instanceof ProjectError) throw error;
      // Serializable commit conflicts can arrive directly from the pg adapter.
      if (
        error instanceof Error &&
        error.name === "DriverAdapterError" &&
        error.cause &&
        typeof error.cause === "object" &&
        "kind" in error.cause &&
        error.cause.kind === "TransactionWriteConflict"
      ) {
        if (attempt < 2) continue;
        throw new ProjectError("CONFLICT");
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2034" && attempt < 2) continue;
        if (["P2034", "P2025", "P2002", "P2003"].includes(error.code))
          throw new ProjectError("CONFLICT");
      }
      // Database details and task content never cross this boundary.
      throw new ProjectError("UNAVAILABLE");
    }
  }
}

export async function projectActor(
  transaction: Prisma.TransactionClient,
  actor: Actor | null | undefined,
): Promise<Actor> {
  if (!actor) throw new ProjectError("UNAUTHENTICATED");
  if (!projectIdentifierSchema.safeParse(actor.id).success)
    throw new ProjectError("FORBIDDEN");
  const current = await transaction.user.findUnique({
    where: { id: actor.id },
    select: { id: true, role: true, active: true },
  });
  if (!current || !can(current, "project.read"))
    throw new ProjectError("FORBIDDEN");
  return current;
}

export function projectInstant(clock: Clock): Date {
  const now = clock.now();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
    throw new RangeError("Projects require a valid clock instant.");
  return now;
}

export function projectId(id: string): string {
  const parsed = projectIdentifierSchema.safeParse(id);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  return parsed.data;
}
