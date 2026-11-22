import { createHash } from "node:crypto";
import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  compareDayPlanSuggestions,
  compareDayPlanTasks,
  dayPlanInputSchema,
  dayPlanIsOverdue,
  dayPlanOpenStatuses,
  dayPlanSuggestionReason,
  planHistoryDates,
  planPromptHideAt,
  usualCompletedTasks,
  type DayPlanContext,
  type DayPlanResult,
  type DayPlanSuggestion,
  type DayPlanTask,
} from "../../lib/day-plan";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  endOfWorkWeek,
  isWorkingDay,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { applyTaskStatus } from "./task-lifecycle";
import {
  appendTaskActivity,
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";
import { applyTaskPatch } from "./tasks";

function savedPlan(
  transaction: Prisma.TransactionClient,
  userId: string,
  date: Date,
) {
  return transaction.dayPlan.findUnique({
    where: { userId_date: { userId, date } },
    select: { id: true, plannedAt: true },
  });
}

export async function readDayPlanPrompt(
  transaction: Prisma.TransactionClient,
  actorId: string,
  now: Date,
  holidays: ReadonlySet<string>,
): Promise<{ hideAt: string } | null> {
  const today = todayInBusinessTz(now);
  if (!isWorkingDay(today, holidays)) return null;
  const setting = await transaction.setting.findUnique({
    where: { key: "plan.cardHideAt" },
    select: { value: true },
  });
  const configured = setting?.value;
  const hideTime =
    typeof configured === "string" &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(configured)
      ? configured
      : undefined;
  const hideAt = planPromptHideAt(now, holidays, hideTime);
  if (
    !hideAt ||
    (await savedPlan(transaction, actorId, calendarDateToStorage(today)))
  )
    return null;
  return { hideAt };
}

const projectFields = { id: true, name: true } as const;
const personFields = { id: true, nameEn: true, nameAr: true } as const;

async function planRows(
  transaction: Prisma.TransactionClient,
  current: Actor,
  now: Date,
  today: string,
) {
  const weekEnd = calendarDateToStorage(endOfWorkWeek(today));
  const rows = await transaction.task.findMany({
    where: {
      AND: [
        visibleTasksWhere(current),
        {
          ownerId: current.id,
          acceptance: "ACCEPTED",
          status: { in: [...dayPlanOpenStatuses] },
          dueDate: { not: null },
        },
        {
          OR: [
            { dueDate: { lte: weekEnd } },
            { status: "IN_PROGRESS" },
            { priority: { in: ["HIGH", "URGENT"] } },
          ],
        },
      ],
    },
    include: { project: { select: projectFields } },
  });
  const overdue = new Map<string, { row: Task; task: DayPlanTask }>();
  const suggestions = new Map<string, { row: Task; task: DayPlanSuggestion }>();
  for (const row of rows) {
    if (!row.dueDate || row.status === "DONE" || row.status === "DROPPED")
      continue;
    const task: DayPlanTask = {
      id: row.id,
      title: row.title,
      status: row.status,
      priority: row.priority,
      dueDate: calendarDateFromStorage(row.dueDate),
      dueTime: row.dueTime,
      plannedDate: row.plannedDate
        ? calendarDateFromStorage(row.plannedDate)
        : null,
      updatedAt: row.updatedAt.toISOString(),
      isPrivate: row.isPrivate,
      project: row.project,
      canHandOver: can(current, "task.changeOwner", row),
    };
    if (dayPlanIsOverdue(task, now)) overdue.set(task.id, { row, task });
    else {
      const reason = dayPlanSuggestionReason(task, today);
      if (reason) suggestions.set(task.id, { row, task: { ...task, reason } });
    }
  }
  return { overdue, suggestions };
}

async function holidayDates(
  transaction: Prisma.TransactionClient,
): Promise<string[]> {
  const rows = await transaction.holiday.findMany({
    select: { date: true },
    orderBy: { date: "asc" },
  });
  return rows.map(({ date }) => calendarDateFromStorage(date));
}

async function completionForecast(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  today: string,
  holidays: ReadonlySet<string>,
) {
  const person = await transaction.user.findUniqueOrThrow({
    where: { id: actor.id },
    select: { onboardedAt: true },
  });
  const dates = planHistoryDates(today, person.onboardedAt, holidays);
  if (dates.length < 10) return null;
  const completions = await transaction.task.findMany({
    where: {
      AND: [
        visibleTasksWhere(actor),
        {
          ownerId: actor.id,
          acceptance: "ACCEPTED",
          status: "DONE",
          completedAt: {
            gte: deadlineInstant(dates[0], "00:00"),
            lt: deadlineInstant(today, "00:00"),
          },
        },
      ],
    },
    select: { completedAt: true },
  });
  return usualCompletedTasks(
    dates,
    completions.flatMap(({ completedAt }) =>
      completedAt ? [todayInBusinessTz(completedAt)] : [],
    ),
  );
}

export async function getDayPlanContext(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  clock: Clock,
): Promise<DayPlanContext> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const existing = await savedPlan(
      transaction,
      current.id,
      calendarDateToStorage(today),
    );
    const holidays = await holidayDates(transaction);
    const holidaySet = new Set(holidays);
    const { overdue, suggestions } = await planRows(
      transaction,
      current,
      now,
      today,
    );
    const people = [...overdue.values()].some(({ task }) => task.canHandOver)
      ? await transaction.user.findMany({
          where: { id: { not: current.id }, active: true },
          select: personFields,
          orderBy: [{ nameEn: "asc" }, { id: "asc" }],
        })
      : [];
    return {
      actorId: current.id,
      now: now.toISOString(),
      today,
      plannedAt: existing?.plannedAt.toISOString() ?? null,
      workingDay: isWorkingDay(today, holidaySet),
      holidays,
      people,
      usualCompleted: await completionForecast(
        transaction,
        current,
        today,
        holidaySet,
      ),
      overdue: [...overdue.values()]
        .map(({ task }) => task)
        .sort(compareDayPlanTasks),
      suggestions: [...suggestions.values()]
        .map(({ task }) => task)
        .sort(compareDayPlanSuggestions),
    };
  });
}

function matchTask<T extends { row: Task; task: DayPlanTask }>(
  rows: ReadonlyMap<string, T>,
  submitted: { taskId: string; updatedAt: string },
): Task {
  const match = rows.get(submitted.taskId);
  if (!match || match.task.updatedAt !== submitted.updatedAt)
    throw new TaskError("CONFLICT");
  return match.row;
}

export async function startDayPlan(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  input: unknown,
  clock: Clock,
): Promise<DayPlanResult> {
  const parsed = dayPlanInputSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const draft = parsed.data;
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    if (draft.actorId !== current.id) throw new TaskError("FORBIDDEN");
    const now = taskInstant(clock);
    const today = todayInBusinessTz(now);
    if (draft.date !== today) throw new TaskError("CONFLICT");
    const date = calendarDateToStorage(today);
    // Bind a retry to both the client submission identifier and the exact validated draft.
    const id = `plan-${createHash("sha256")
      .update(JSON.stringify([current.id, draft]))
      .digest("hex")}`;
    const outcomeOf = (existing: Awaited<ReturnType<typeof savedPlan>>) => {
      if (existing?.id !== id) throw new TaskError("CONFLICT");
      return { date: today, plannedAt: existing.plannedAt.toISOString() };
    };
    const existing = await savedPlan(transaction, current.id, date);
    if (existing) return outcomeOf(existing);
    if (!isWorkingDay(today, new Set(await holidayDates(transaction))))
      throw new TaskError("CONFLICT");

    const { overdue, suggestions } = await planRows(
      transaction,
      current,
      now,
      today,
    );
    if (draft.decisions.length !== overdue.size)
      throw new TaskError("CONFLICT");
    const decisions = draft.decisions.map((decision) => {
      const task = matchTask(overdue, decision);
      if (
        decision.action === "HAND_OVER" &&
        !can(current, "task.changeOwner", task)
      )
        throw new TaskError("CONFLICT");
      return { decision, task };
    });
    const selected = draft.selections.map((selection) =>
      matchTask(suggestions, selection),
    );
    const reserved = await transaction.dayPlan.createMany({
      data: [{ id, userId: current.id, date, plannedAt: now }],
      skipDuplicates: true,
    });
    if (!reserved.count)
      return outcomeOf(await savedPlan(transaction, current.id, date));

    for (const { decision, task } of decisions) {
      switch (decision.action) {
        case "TODAY":
          selected.push(task);
          break;
        case "NEW_DATE":
          if (
            dayPlanIsOverdue(
              { dueDate: decision.dueDate, dueTime: task.dueTime },
              now,
            )
          )
            throw new TaskError("INVALID_INPUT");
          await applyTaskPatch(
            transaction,
            current,
            task,
            { dueDate: decision.dueDate },
            now,
          );
          break;
        case "HAND_OVER":
          if (decision.ownerId === current.id)
            throw new TaskError("INVALID_INPUT");
          await applyTaskPatch(
            transaction,
            current,
            task,
            { ownerId: decision.ownerId },
            now,
          );
          break;
        case "DROP":
          await applyTaskStatus(
            transaction,
            current,
            task,
            { action: "DROP", reason: decision.reason },
            now,
          );
          break;
      }
    }
    for (const task of selected) {
      if (task.plannedDate?.getTime() === date.getTime()) continue;
      const updated = await transaction.task.update({
        where: {
          id: task.id,
          AND: [visibleTasksWhere(current)],
          ownerId: current.id,
        },
        data: { plannedDate: date, updatedAt: now, lastActivityAt: now },
      });
      await appendTaskActivity(transaction, current, updated, now, [
        { type: "PLANNED", data: { date: today } },
      ]);
    }
    return { date: today, plannedAt: now.toISOString() };
  });
}
