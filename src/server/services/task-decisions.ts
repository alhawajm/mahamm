import { createHash } from "node:crypto";
import type { Prisma, Task } from "../../generated/prisma/client";
import type { Actor } from "../auth/permissions";
import { applyTaskStatus } from "./task-lifecycle";
import { applyTaskPatch } from "./tasks";

type TaskDecision =
  | { action: "NEW_DATE"; dueDate: string }
  | { action: "HAND_OVER"; ownerId: string }
  | { action: "DROP"; reason: string };

type DecisionVersion = Pick<
  Task,
  | "updatedAt"
  | "status"
  | "acceptance"
  | "ownerId"
  | "isPrivate"
  | "dueDate"
  | "dueTime"
  | "rolloverCount"
  | "isBlocked"
>;

export function taskDecisionFingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function taskDecisionRevision(task: DecisionVersion): string {
  return taskDecisionFingerprint([
    task.updatedAt,
    task.status,
    task.acceptance,
    task.ownerId,
    task.isPrivate,
    task.dueDate,
    task.dueTime,
    task.rolloverCount,
    task.isBlocked,
  ]);
}

/** Apply a decision after the calling surface validates its eligibility. */
export function applyTaskDecision(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  decision: TaskDecision,
  now: Date,
): Promise<Task> {
  switch (decision.action) {
    case "NEW_DATE":
      return applyTaskPatch(
        transaction,
        actor,
        task,
        { dueDate: decision.dueDate },
        now,
      );
    case "HAND_OVER":
      return applyTaskPatch(
        transaction,
        actor,
        task,
        { ownerId: decision.ownerId },
        now,
      );
    case "DROP":
      return applyTaskStatus(
        transaction,
        actor,
        task,
        { action: "DROP", reason: decision.reason },
        now,
      );
  }
}
