import type { Prisma, Task } from "../../generated/prisma/client";
import {
  isTaskOverdueForSplit,
  type TaskSplitInput,
} from "../../lib/task-split";
import type { Actor } from "../auth/permissions";
import { applyTaskStatus } from "./task-lifecycle";
import { applyTaskSplit } from "./task-split";
import { TaskError } from "./task-transaction";
import { applyTaskPatch } from "./tasks";

export {
  taskDecisionFingerprint,
  taskDecisionRevision,
} from "./task-decision-version";

type TaskDecision =
  | { action: "NEW_DATE"; dueDate: string }
  | { action: "HAND_OVER"; ownerId: string }
  | ({ action: "SPLIT" } & TaskSplitInput)
  | { action: "DROP"; reason: string };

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
    case "SPLIT":
      if (!isTaskOverdueForSplit(task.dueDate, task.dueTime, now))
        throw new TaskError("CONFLICT");
      return applyTaskSplit(
        transaction,
        actor,
        task,
        { title: decision.title, dueDate: decision.dueDate },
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
