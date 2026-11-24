import {
  Prisma,
  type PrismaClient,
  type Task,
} from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { taskIdentifierSchema } from "../../lib/tasks";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";

export type TaskDatabase = Pick<PrismaClient, "$transaction">;
export type TaskErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "WIP_LIMIT"
  | "UNAVAILABLE";
export class TaskError extends Error {
  constructor(readonly code: TaskErrorCode) {
    super(code);
    this.name = "TaskError";
  }
}

/** Serializable retries rerun authorization and resource reads, not stale decisions. */
export async function taskTransaction<T>(
  database: TaskDatabase,
  work: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await database.$transaction(work, {
        isolationLevel: "Serializable",
        timeout: 15_000,
      });
    } catch (error) {
      if (error instanceof TaskError) throw error;
      const code =
        error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "";
      // The PostgreSQL adapter can expose a commit conflict before Prisma assigns P2034.
      const adapterCause =
        error instanceof Error && error.name === "DriverAdapterError"
          ? error.cause
          : null;
      if (
        code === "P2034" ||
        (adapterCause &&
          typeof adapterCause === "object" &&
          "kind" in adapterCause &&
          adapterCause.kind === "TransactionWriteConflict")
      ) {
        if (attempt < 2) continue;
        throw new TaskError("CONFLICT");
      }
      if (["P2025", "P2002", "P2003"].includes(code))
        throw new TaskError("CONFLICT");
      // Database diagnostics may contain task content. Expose only a stable code.
      throw new TaskError("UNAVAILABLE");
    }
  }
}

export async function taskActor(
  transaction: Prisma.TransactionClient,
  actor: Pick<Actor, "id"> | null | undefined,
): Promise<Actor> {
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  if (!taskIdentifierSchema.safeParse(actor.id).success)
    throw new TaskError("FORBIDDEN");
  const current = await transaction.user.findUnique({
    where: { id: actor.id },
    select: { id: true, role: true, active: true },
  });
  if (!current || !can(current, "task.create"))
    throw new TaskError("FORBIDDEN");
  return current;
}

export async function visibleTask(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  id: string,
): Promise<Task> {
  const parsed = taskIdentifierSchema.safeParse(id);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const task = await transaction.task.findFirst({
    where: { AND: [visibleTasksWhere(actor), { id: parsed.data }] },
  });
  if (!task) throw new TaskError("NOT_FOUND");
  return task;
}

export function taskInstant(clock: Clock): Date {
  const instant = clock.now();
  if (!(instant instanceof Date) || !Number.isFinite(instant.getTime()))
    throw new RangeError("Task mutations require a valid clock instant.");
  return instant;
}

export type TaskActivityEvent = { type: string; data: Prisma.InputJsonObject };

/** Call only inside the authorized mutation's transaction. Never rewrite history. */
export async function appendTaskActivity(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  now: Date,
  events: readonly TaskActivityEvent[],
): Promise<void> {
  await transaction.activity.createMany({
    data: events.map((event) => ({
      ...event,
      taskId: task.id,
      projectId: task.projectId,
      actorId: actor.id,
      createdAt: now,
    })),
  });
}
