import type { Prisma, Recurrence, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  firstRecurrenceNominalDate,
  snapRecurrenceDueDate,
  type WeeklyRecurrencePattern,
} from "../../lib/recurrence-calendar";
import {
  taskRecurrenceInputSchema,
  type TaskRecurrenceDto,
} from "../../lib/task-recurrence";
import {
  addWorkingDays,
  calendarDateFromStorage,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../lib/time";
import { can, type Actor } from "../auth/permissions";
import {
  TaskError,
  appendTaskActivity,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskDatabase,
} from "./task-transaction";

type RequestActor = Pick<Actor, "id"> | null | undefined;
const recurrenceFields = {
  id: true,
  ownerId: true,
  active: true,
  weekdays: true,
  everyNWeeks: true,
  nextDate: true,
} satisfies Prisma.RecurrenceSelect;
type Schedule = Pick<Recurrence, keyof typeof recurrenceFields>;

async function recurrenceContext(
  transaction: Prisma.TransactionClient,
  actor: RequestActor,
  taskId: string,
) {
  const current = await taskActor(transaction, actor);
  const task = await visibleTask(transaction, current, taskId);
  if (task.acceptance !== "ACCEPTED") throw new TaskError("NOT_FOUND");
  const recurrence = task.recurrenceId
    ? await transaction.recurrence.findUniqueOrThrow({
        where: { id: task.recurrenceId },
        select: recurrenceFields,
      })
    : null;
  const canManage = can(current, "task.recurrence.manage", {
    ...task,
    recurrenceOwnerId: recurrence?.ownerId ?? null,
  });
  return { current, task, recurrence, canManage };
}

async function holidayDates(transaction: Prisma.TransactionClient) {
  const rows = await transaction.holiday.findMany({ select: { date: true } });
  return new Set(rows.map(({ date }) => calendarDateFromStorage(date)));
}

function orderedWeekdays(weekdays: readonly number[]) {
  return [...new Set(weekdays)].sort((first, second) => first - second);
}

function activeRule(recurrence: Schedule, holidays: ReadonlySet<string>) {
  return {
    canManage: true,
    rule: {
      weekdays: orderedWeekdays(recurrence.weekdays),
      everyNWeeks: recurrence.everyNWeeks,
      nextDueDate: snapRecurrenceDueDate(
        calendarDateFromStorage(recurrence.nextDate),
        holidays,
      ),
    },
  } satisfies TaskRecurrenceDto;
}

function startsAfter(
  task: Task,
  today: string,
  pattern: WeeklyRecurrencePattern,
  holidays: ReadonlySet<string>,
): Date {
  if (!task.dueDate) throw new TaskError("CONFLICT");
  const dueDate = calendarDateFromStorage(task.dueDate);
  const anchor = dueDate > today ? dueDate : today;
  // Dates before the next working day would snap back onto or before the anchor.
  const earliest = addWorkingDays(anchor, 1, holidays);
  // Start on the first eligible weekday. The stored interval applies from that week.
  return calendarDateToStorage(
    firstRecurrenceNominalDate(earliest, { ...pattern, everyNWeeks: 1 }),
  );
}

async function recordScheduleChange(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  now: Date,
  recurrenceId: string,
) {
  await transaction.task.update({
    where: { id: task.id },
    data: { recurrenceId, updatedAt: now, lastActivityAt: now },
  });
  await appendTaskActivity(transaction, current, task, now, [
    { type: "UPDATED", data: { fields: ["recurrence"] } },
  ]);
}

export function getTaskRecurrence(
  database: TaskDatabase,
  actor: RequestActor,
  taskId: string,
): Promise<TaskRecurrenceDto> {
  return taskTransaction(database, async (transaction) => {
    const { canManage, recurrence } = await recurrenceContext(
      transaction,
      actor,
      taskId,
    );
    if (!canManage || !recurrence?.active) return { canManage, rule: null };
    return activeRule(recurrence, await holidayDates(transaction));
  });
}

export async function updateTaskRecurrence(
  database: TaskDatabase,
  actor: RequestActor,
  taskId: string,
  input: unknown,
  clock: Clock,
): Promise<TaskRecurrenceDto> {
  const parsed = taskRecurrenceInputSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const command = parsed.data;
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const { current, task, recurrence, canManage } = await recurrenceContext(
      transaction,
      actor,
      taskId,
    );
    if (!canManage) throw new TaskError("FORBIDDEN");
    if (command.action === "STOP") {
      if (recurrence?.active) {
        await transaction.recurrence.update({
          where: { id: recurrence.id },
          data: { active: false },
        });
        await recordScheduleChange(
          transaction,
          current,
          task,
          now,
          recurrence.id,
        );
      }
      return { canManage: true, rule: null };
    }

    const holidays = await holidayDates(transaction);
    const { weekdays, everyNWeeks } = command;
    if (
      recurrence?.active &&
      recurrence.everyNWeeks === everyNWeeks &&
      orderedWeekdays(recurrence.weekdays).join(",") === weekdays.join(",")
    )
      return activeRule(recurrence, holidays);

    const pattern = { weekdays, everyNWeeks };
    const nextDate = startsAfter(
      task,
      todayInBusinessTz(now),
      pattern,
      holidays,
    );
    const schedule = { ...pattern, nextDate, active: true };
    let saved: Schedule;
    if (recurrence) {
      saved = await transaction.recurrence.update({
        where: { id: recurrence.id },
        data: schedule,
        select: recurrenceFields,
      });
    } else {
      const checklist = await transaction.checklistItem.findMany({
        where: { taskId: task.id },
        orderBy: [{ sortKey: "asc" }, { id: "asc" }],
        select: { text: true },
      });
      saved = await transaction.recurrence.create({
        data: {
          ...schedule,
          ownerId: current.id,
          sourceTaskId: task.id,
          projectId: task.projectId,
          title: task.title,
          isPrivate: task.isPrivate,
          checklist: checklist.map(({ text }) => text),
        },
        select: recurrenceFields,
      });
    }
    await recordScheduleChange(transaction, current, task, now, saved.id);
    return activeRule(saved, holidays);
  });
}
