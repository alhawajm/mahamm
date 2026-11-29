import { forbidden, notFound, redirect } from "next/navigation";
import { TaskDetailSurface } from "../../../features/task-detail/task-detail-surface";
import { systemClock } from "../../../lib/clock";
import type { TaskDetailDto } from "../../../lib/task-detail";
import { requireCompletedEntry } from "../../../server/entry-context";
import { getTaskDetail } from "../../../server/services/task-detail";
import { TaskError } from "../../../server/services/task-transaction";

export type TaskDetailRouteProps = {
  params: Promise<{ taskId: string }>;
  searchParams?: Promise<{ intent?: string | string[] }>;
};

export async function TaskDetailRoute({
  params,
  searchParams,
  overlay = false,
}: TaskDetailRouteProps & { overlay?: boolean }) {
  const [{ actor }, { taskId }, search] = await Promise.all([
    requireCompletedEntry(),
    params,
    searchParams,
  ]);
  const { db } = await import("../../../server/db");
  let detail: TaskDetailDto | undefined;
  try {
    detail = await getTaskDetail(db, actor, taskId, systemClock);
  } catch (error) {
    if (error instanceof TaskError) {
      if (error.code === "NOT_FOUND" || error.code === "INVALID_INPUT")
        notFound();
      if (error.code === "UNAUTHENTICATED") redirect("/sign-in");
      if (error.code === "FORBIDDEN") forbidden();
    }
  }
  return (
    <TaskDetailSurface
      key={taskId}
      actorId={actor.id}
      taskId={taskId}
      overlay={overlay}
      initialData={detail}
      blockIntent={search?.intent === "block"}
    />
  );
}
