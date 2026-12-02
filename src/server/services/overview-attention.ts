import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  overviewAttentionLimit,
  type OverviewAttentionData,
  type OverviewAttentionDecision,
} from "../../lib/overview-attention";
import { overdueWorkingDays } from "../../lib/reminders";
import { taskStatusTransitions } from "../../lib/task-lifecycle";
import { canOfferTaskSplit } from "../../lib/task-split";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { readReminderContext } from "./reminder-context";
import {
  applyTaskDecision,
  taskDecisionFingerprint,
  taskDecisionRevision,
} from "./task-decisions";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskDatabase,
} from "./task-transaction";

const openStatuses = taskStatusTransitions.DROP.from;
const receiptType = "OVERVIEW_DECISION_RECEIPT";

const person = {
  id: true,
  nameEn: true,
  nameAr: true,
  active: true,
} satisfies Prisma.UserSelect;

function escalatedWorkingDays(
  dueDate: Date,
  dueTime: string | null,
  today: string,
  now: Date,
  reminders: Awaited<ReturnType<typeof readReminderContext>>,
) {
  const daysLate = overdueWorkingDays(
    dueDate,
    dueTime,
    today,
    now,
    reminders.holidays,
  );
  return daysLate !== null && daysLate >= reminders.thresholds.overdueEscalation
    ? daysLate
    : null;
}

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
              status: { in: [...openStatuses] },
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
          requester: { select: { active: true } },
          creatorId: true,
          owner: { select: person },
          project: { select: { id: true, name: true, status: true } },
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
        const daysLate = escalatedWorkingDays(
          task.dueDate,
          task.dueTime,
          today,
          now,
          reminders,
        );
        if (daysLate === null) return [];
        return [
          {
            id: task.id,
            title: task.title,
            dueDate: calendarDateFromStorage(task.dueDate),
            dueTime: task.dueTime,
            owner: task.owner,
            requesterId: task.requesterId,
            project: task.project && {
              id: task.project.id,
              name: task.project.name,
            },
            daysLate,
            canHandOver: can(current, "task.changeOwner", task),
            canSplit: canOfferTaskSplit(task, now),
            revision: taskDecisionRevision(task),
          },
        ];
      }),
    };
  });
}

export function submitOverviewAttentionDecision(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  decision: OverviewAttentionDecision,
  clock: Clock,
): Promise<Task> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    if (!can(current, "overview.read")) throw new TaskError("FORBIDDEN");
    const task = await visibleTask(transaction, current, decision.taskId);
    if (task.isPrivate) throw new TaskError("NOT_FOUND");

    const { taskId, revision, decisionId, action, ...input } = decision;
    const requestHash = taskDecisionFingerprint([
      taskId,
      revision,
      action,
      input,
    ]);
    const id = `overview-decision:${taskDecisionFingerprint([current.id, decisionId])}`;
    const receipt = await transaction.activity.findUnique({ where: { id } });
    if (receipt) {
      const data = receipt.data;
      if (
        receipt.type !== receiptType ||
        receipt.taskId !== task.id ||
        receipt.actorId !== current.id ||
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        data.requestHash !== requestHash
      )
        throw new TaskError("CONFLICT");
      return task;
    }

    if (
      revision !== taskDecisionRevision(task) ||
      task.acceptance !== "ACCEPTED" ||
      !openStatuses.some((status) => status === task.status) ||
      task.createdAt > now ||
      !task.dueDate
    )
      throw new TaskError("CONFLICT");
    const reminders = await readReminderContext(transaction, today);
    if (
      escalatedWorkingDays(
        task.dueDate,
        task.dueTime,
        today,
        now,
        reminders,
      ) === null
    )
      throw new TaskError("CONFLICT");

    const updated = await applyTaskDecision(
      transaction,
      current,
      task,
      decision,
      now,
    );
    const recorded = await transaction.activity.createMany({
      data: [
        {
          id,
          type: receiptType,
          taskId: task.id,
          projectId: task.projectId,
          actorId: current.id,
          createdAt: now,
          data: { requestHash },
        },
      ],
      skipDuplicates: true,
    });
    if (!recorded.count) throw new TaskError("CONFLICT");
    return updated;
  });
}
