import { z } from "zod";
import { calendarDateFromStorage, deadlineInstant } from "./time";

const ownerId = z.string().min(1);
const auditedCompletion = z.object({
  ownerId,
  deadlineAt: z.iso.datetime(),
});
const priorDeadline = z.object({
  from: z.iso.date().nullable(),
  fromTime: z.string().nullable(),
});
const priorOwner = z.object({ from: ownerId });
const doneEvent = z.object({ to: z.literal("DONE"), completion: z.unknown() });

interface CompletedTask {
  ownerId: string;
  completedAt: Date;
  dueDate: Date | null;
  dueTime: string | null;
}

export interface CompletionEvent {
  type: string;
  data: unknown;
  createdAt: Date;
}

function effectiveDeadline(date: string | null, time: string | null) {
  if (date === null) return null;
  try {
    return deadlineInstant(date, time);
  } catch {
    return null;
  }
}

/** Events arrive in chronological order. The current completion owns its snapshot. */
export function completionHistory(
  task: CompletedTask,
  events: readonly CompletionEvent[],
): { ownerId: string | null; deadlineAt: Date | null } {
  const completedAt = task.completedAt.getTime();
  for (const event of events.toReversed()) {
    if (
      event.type !== "STATUS_CHANGED" ||
      event.createdAt.getTime() !== completedAt
    )
      continue;
    const status = doneEvent.safeParse(event.data);
    if (!status.success || status.data.completion === undefined) continue;
    const snapshot = auditedCompletion.safeParse(status.data.completion);
    return snapshot.success
      ? {
          ownerId: snapshot.data.ownerId,
          deadlineAt: new Date(snapshot.data.deadlineAt),
        }
      : { ownerId: null, deadlineAt: null };
  }

  // Before completion snapshots, the first subsequent edit recorded the old value.
  const dueChange = events.find(
    ({ type, createdAt }) =>
      type === "DUE_CHANGED" && createdAt.getTime() >= completedAt,
  );
  const ownerChange = events.find(
    ({ type, createdAt }) =>
      type === "OWNER_CHANGED" && createdAt.getTime() >= completedAt,
  );
  const previousDue = priorDeadline.safeParse(dueChange?.data);
  const previousOwner = priorOwner.safeParse(ownerChange?.data);
  return {
    ownerId: ownerChange
      ? previousOwner.success && ownerChange.createdAt.getTime() > completedAt
        ? previousOwner.data.from
        : null
      : task.ownerId,
    deadlineAt: dueChange
      ? previousDue.success && dueChange.createdAt.getTime() > completedAt
        ? effectiveDeadline(previousDue.data.from, previousDue.data.fromTime)
        : null
      : effectiveDeadline(
          task.dueDate ? calendarDateFromStorage(task.dueDate) : null,
          task.dueTime,
        ),
  };
}
