import type { QueryClient } from "@tanstack/react-query";
import {
  projectTaskFiltersSchema,
  type ProjectDetailDto,
  type ProjectTaskFilters,
} from "../../lib/projects";
import {
  taskCreateInputSchema,
  type TaskCreateInput,
  type TaskDto,
} from "../../lib/tasks";
import {
  deadlineInstant,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import { snapshotProjects } from "../projects/cache";

export {
  lockProjectCache,
  restoreProjects,
  snapshotProjects,
} from "../projects/cache";

/** IDs and time come from the caller; ordinary capture never assigns directly. */
export function createOptimisticCaptureTask(
  actorId: string,
  input: TaskCreateInput,
  tempId: string,
  now: Date,
): TaskDto {
  const today = todayInBusinessTz(now);
  const values = taskCreateInputSchema.parse(input);
  const ownerId = values.ownerId ?? actorId;
  if (!actorId.trim() || !tempId.trim())
    throw new RangeError("Capture requires actor and temporary identifiers.");
  if (values.isPrivate && ownerId !== actorId)
    throw new RangeError("Private capture must remain self-owned.");
  const dueDate =
    values.dueDate ?? (ownerId === actorId ? endOfWorkWeek(today) : null);
  if (values.dueTime && !dueDate)
    throw new RangeError("A capture time requires a date.");
  const instant = now.toISOString();
  return {
    id: tempId,
    title: values.title,
    description: values.description ?? null,
    ownerId,
    creatorId: actorId,
    requesterId: values.requesterId ?? actorId,
    projectId: values.projectId ?? null,
    reviewerId: null,
    status: "TODO",
    acceptance: ownerId === actorId ? "ACCEPTED" : "PENDING",
    priority: values.priority,
    dueDate,
    dueTime: values.dueTime ?? null,
    plannedDate: null,
    isPrivate: values.isPrivate,
    isBlocked: false,
    blockedReason: null,
    blockedSince: null,
    rolloverCount: 0,
    lastActivityAt: instant,
    startedAt: null,
    completedAt: null,
    droppedAt: null,
    dropReason: null,
    createdAt: instant,
    updatedAt: instant,
  };
}

function matches(
  task: TaskDto,
  filter: ProjectTaskFilters,
  now: Date,
  today: string,
) {
  const open = task.status !== "DONE" && task.status !== "DROPPED";
  if (filter.ownerId && task.ownerId !== filter.ownerId) return false;
  if (filter.blocked && (!task.isBlocked || !open)) return false;
  if (!filter.due) return true;
  if (!open || !task.dueDate) return false;
  if (filter.due === "OVERDUE")
    return (
      deadlineInstant(task.dueDate, task.dueTime).getTime() < now.getTime()
    );
  const end = endOfWorkWeek(today);
  return filter.due === "LATER"
    ? task.dueDate > end
    : task.dueDate >= startOfWorkWeek(today) && task.dueDate <= end;
}

/** Caller holds the shared project lock through ACK/rollback and invalidation. */
export function applyCaptureTaskCache(
  client: QueryClient,
  actorId: string,
  task: TaskDto,
  options: { now: Date; replaceId?: string },
) {
  const today = todayInBusinessTz(options.now);
  for (const [key, cached] of snapshotProjects(client, actorId)) {
    if (!cached || "projects" in cached) continue;
    const parsed = projectTaskFiltersSchema.safeParse(key[4]);
    if (!parsed.success) continue;
    const tasks = cached.tasks.filter(
      (row) => row.id !== task.id && row.id !== options.replaceId,
    );
    const include =
      task.projectId === cached.id &&
      task.acceptance === "ACCEPTED" &&
      (!task.isPrivate || task.ownerId === actorId) &&
      matches(task, parsed.data, options.now, today);
    if (!include && tasks.length === cached.tasks.length) continue;
    if (include) tasks.push({ ...task });
    tasks.sort(
      (left, right) =>
        Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
        left.id.localeCompare(right.id, "en"),
    );
    // Metrics and People represent the whole visible project, not this filtered slice.
    client.setQueryData<ProjectDetailDto>(key, { ...cached, tasks });
  }
}

/** Undo removes task rows only; authoritative global summaries are refetched. */
export function removeCaptureTaskCache(
  client: QueryClient,
  actorId: string,
  taskId: string,
) {
  for (const [key, cached] of snapshotProjects(client, actorId)) {
    if (!cached || "projects" in cached) continue;
    const tasks = cached.tasks.filter((task) => task.id !== taskId);
    if (tasks.length !== cached.tasks.length)
      client.setQueryData<ProjectDetailDto>(key, { ...cached, tasks });
  }
}
