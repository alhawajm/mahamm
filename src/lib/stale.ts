import type { Task } from "../generated/prisma/client";

type StaleTask = Pick<
  Task,
  "ownerId" | "acceptance" | "status" | "lastActivityAt"
>;

/** An owner nudge can only be used for the activity period it was issued for. */
export function matchesStalePeriod(
  task: StaleTask | null,
  recipientId: string,
  noticeData: unknown,
): boolean {
  return (
    task?.ownerId === recipientId &&
    task.acceptance === "ACCEPTED" &&
    task.status === "IN_PROGRESS" &&
    !!noticeData &&
    typeof noticeData === "object" &&
    "lastActivityAt" in noticeData &&
    noticeData.lastActivityAt === task.lastActivityAt.toISOString()
  );
}
