import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import type { MyDay } from "../../lib/my-day";
import {
  decisionThresholdSchema,
  defaultDecisionRules,
} from "../../lib/needs-decision";
import { canOfferTaskSplit } from "../../lib/task-split";
import {
  addCalendarDays,
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  endOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { receivingRequestsWhere } from "./inbox";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";
import { readDayPlanPrompt } from "./day-plan";
import { taskDecisionRevision } from "./task-decision-version";

const person = { id: true, nameEn: true, nameAr: true } as const;
const taskFields = {
  id: true,
  title: true,
  description: true,
  ownerId: true,
  creatorId: true,
  requesterId: true,
  reviewerId: true,
  projectId: true,
  status: true,
  acceptance: true,
  updatedAt: true,
  priority: true,
  dueDate: true,
  dueTime: true,
  plannedDate: true,
  isPrivate: true,
  isBlocked: true,
  blockedReason: true,
  rolloverCount: true,
  completedAt: true,
  startedAt: true,
  lastActivityAt: true,
  createdAt: true,
  owner: { select: person },
  project: { select: { id: true, name: true, status: true } },
  checklist: { select: { done: true } },
} satisfies Prisma.TaskSelect;

const inboxFields = {
  id: true,
  title: true,
  requester: { select: person },
} satisfies Prisma.TaskSelect;
const latestFirst = [
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.TaskOrderByWithRelationInput[];

const rolloverThreshold = "rollover.decisionThreshold";
const overdueThreshold = "overdue.escalateAfterWD";

async function readDecisionRules(transaction: Prisma.TransactionClient) {
  const rows = await transaction.setting.findMany({
    where: { key: { in: [rolloverThreshold, overdueThreshold] } },
    select: { key: true, value: true },
  });
  const values = new Map(rows.map(({ key, value }) => [key, value]));
  function threshold(key: string, fallback: number) {
    const result = decisionThresholdSchema.safeParse(values.get(key));
    return result.success ? result.data : fallback;
  }
  return {
    rolloverCount: threshold(
      rolloverThreshold,
      defaultDecisionRules.rolloverCount,
    ),
    overdueWorkingDays: threshold(
      overdueThreshold,
      defaultDecisionRules.overdueWorkingDays,
    ),
  };
}

async function inboxPreview(
  transaction: Prisma.TransactionClient,
  actor: Actor,
) {
  const received = receivingRequestsWhere(actor);
  const featured = await transaction.task.findMany({
    where: { AND: [received, { requester: { role: "EXECUTIVE" } }] },
    select: inboxFields,
    orderBy: latestFirst,
    take: 3,
  });
  const remaining = 3 - featured.length;
  const ordinary = remaining
    ? await transaction.task.findMany({
        where: {
          AND: [received, { requester: { role: { not: "EXECUTIVE" } } }],
        },
        select: inboxFields,
        orderBy: latestFirst,
        take: remaining,
      })
    : [];
  return [
    ...featured.map((request) => ({ ...request, fromChairman: true })),
    ...ordinary.map((request) => ({ ...request, fromChairman: false })),
  ];
}

export async function getMyDay(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  clock: Clock,
  includeDecisionRules = true,
): Promise<MyDay> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  const weekEnd = endOfWorkWeek(today);
  const dayStart = deadlineInstant(today, "00:00");
  const nextDayStart = deadlineInstant(addCalendarDays(today, 1), "00:00");

  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const rows = await transaction.task.findMany({
      where: {
        AND: [
          visibleTasksWhere(current),
          { acceptance: "ACCEPTED" },
          {
            OR: [
              {
                status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] },
                OR: [
                  {
                    ownerId: current.id,
                    OR: [
                      { dueDate: { lte: calendarDateToStorage(weekEnd) } },
                      { plannedDate: calendarDateToStorage(today) },
                    ],
                  },
                  { status: "IN_REVIEW", reviewerId: current.id },
                  { requesterId: current.id, ownerId: { not: current.id } },
                ],
              },
              {
                ownerId: current.id,
                status: "DONE",
                completedAt: { gte: dayStart, lt: nextDayStart },
              },
            ],
          },
        ],
      },
      select: taskFields,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const people = await transaction.user.findMany({
      where: { active: true },
      select: person,
      orderBy: [{ nameEn: "asc" }, { id: "asc" }],
    });
    const holidays = await transaction.holiday.findMany({
      select: { date: true },
      orderBy: { date: "asc" },
    });
    const inbox = await inboxPreview(transaction, current);
    const holidayDates = holidays.map(({ date }) =>
      calendarDateFromStorage(date),
    );
    const planPrompt = await readDayPlanPrompt(
      transaction,
      current.id,
      now,
      new Set(holidayDates),
    );
    const decisionRules = includeDecisionRules
      ? await readDecisionRules(transaction)
      : undefined;
    const profile = people.find(({ id }) => id === current.id);
    if (!profile) throw new TaskError("FORBIDDEN");
    const activePeople = new Set(people.map(({ id }) => id));
    return {
      actor: profile,
      now: now.toISOString(),
      today,
      ...(decisionRules ? { decisionRules } : {}),
      holidays: holidayDates,
      planPrompt,
      people,
      inbox,
      tasks: rows.map((row) => {
        const {
          creatorId,
          checklist,
          project,
          acceptance,
          updatedAt,
          ...task
        } = row;
        const resource = { ...task, creatorId };
        const canTransition = can(current, "task.transition", resource);
        const dueDate = task.dueDate
          ? calendarDateFromStorage(task.dueDate)
          : null;
        const canSplit =
          includeDecisionRules &&
          canTransition &&
          task.ownerId === current.id &&
          task.status !== "DONE" &&
          !(task.status === "IN_REVIEW" && task.reviewerId === current.id) &&
          canOfferTaskSplit(
            {
              ...row,
              owner: { active: true },
              requester: { active: activePeople.has(task.requesterId) },
            },
            now,
          );
        return {
          ...task,
          project: project ? { id: project.id, name: project.name } : null,
          dueDate,
          plannedDate: task.plannedDate
            ? calendarDateFromStorage(task.plannedDate)
            : null,
          completedAt: task.completedAt?.toISOString() ?? null,
          startedAt: task.startedAt?.toISOString() ?? null,
          lastActivityAt: task.lastActivityAt.toISOString(),
          createdAt: task.createdAt.toISOString(),
          checklist: {
            total: checklist.length,
            done: checklist.filter(({ done }) => done).length,
          },
          canTransition,
          canReview: can(current, "task.review", resource),
          canSchedule: can(current, "task.edit", resource),
          canHandOver: can(current, "task.changeOwner", resource),
          ...(canSplit && {
            splitRevision: taskDecisionRevision({
              ...task,
              acceptance,
              updatedAt,
            }),
          }),
        };
      }),
    };
  });
}
