import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  overviewAttentionLimit,
  type OverviewAttentionData,
} from "../../lib/overview-attention";
import { overdueWorkingDays } from "../../lib/reminders";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { readReminderContext } from "./reminder-context";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";
import { weeklyReviewTaskRevision } from "./weekly-review-decision";

const person = {
  id: true,
  nameEn: true,
  nameAr: true,
  active: true,
} satisfies Prisma.UserSelect;

export function readOverviewAttention(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  clock: Clock,
): Promise<OverviewAttentionData> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  const date = calendarDateToStorage(today);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    if (!can(current, "overview.read")) throw new TaskError("FORBIDDEN");

    const [reminders, rows, people, upcomingHolidays] = await Promise.all([
      readReminderContext(transaction, today),
      transaction.task.findMany({
        where: {
          AND: [
            visibleTasksWhere(current),
            {
              isPrivate: false,
              acceptance: "ACCEPTED",
              status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] },
              dueDate: { lte: date },
              createdAt: { lte: now },
            },
          ],
        },
        // Working days late cannot increase as due dates move forward.
        // On the same date the earliest effective deadlines come first.
        orderBy: [
          { dueDate: "asc" },
          { dueTime: { sort: "asc", nulls: "last" } },
          { id: "asc" },
        ],
        take: overviewAttentionLimit,
        select: {
          id: true,
          title: true,
          ownerId: true,
          requesterId: true,
          creatorId: true,
          owner: { select: person },
          project: { select: { id: true, name: true } },
          dueDate: true,
          dueTime: true,
          updatedAt: true,
          status: true,
          acceptance: true,
          isPrivate: true,
          isBlocked: true,
          rolloverCount: true,
        },
      }),
      transaction.user.findMany({
        where: { active: true },
        orderBy: [{ nameEn: "asc" }, { id: "asc" }],
        select: person,
      }),
      transaction.holiday.findMany({
        where: { date: { gt: date } },
        select: { date: true },
      }),
    ]);

    return {
      actorId: current.id,
      today,
      updatedAt: now.toISOString(),
      people,
      holidays: [
        ...reminders.holidays,
        ...upcomingHolidays.map((holiday) =>
          calendarDateFromStorage(holiday.date),
        ),
      ].sort(),
      tasks: rows.flatMap((task) => {
        if (!task.dueDate) return [];
        const daysLate = overdueWorkingDays(
          task.dueDate,
          task.dueTime,
          today,
          now,
          reminders.holidays,
        );
        if (
          daysLate === null ||
          daysLate < reminders.thresholds.overdueEscalation
        )
          return [];
        return [
          {
            id: task.id,
            title: task.title,
            dueDate: calendarDateFromStorage(task.dueDate),
            dueTime: task.dueTime,
            owner: task.owner,
            requesterId: task.requesterId,
            project: task.project,
            daysLate,
            canHandOver: can(current, "task.changeOwner", task),
            revision: weeklyReviewTaskRevision(task),
          },
        ];
      }),
    };
  });
}
