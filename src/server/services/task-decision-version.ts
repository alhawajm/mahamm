import { createHash } from "node:crypto";
import type { Task } from "../../generated/prisma/client";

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
