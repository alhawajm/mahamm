import type { Prisma } from "../../generated/prisma/client";
import { notificationDedupeKey } from "../../lib/notification-events";
import { handoffWorkingDays, overdueWorkingDays } from "../../lib/reminders";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  isWorkingDay,
} from "../../lib/time";
import { can } from "../auth/permissions";
import {
  readHandoffDates,
  readReminderContext,
} from "../services/reminder-context";
import {
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";
import { isDue, type BusinessDay } from "./schedule";
import { checkStale } from "./stale-reminders";

export const morningReminderJobs = [
  "overdue",
  "inbox",
  "review",
  "stale",
] as const;
type MorningReminderJob = (typeof morningReminderJobs)[number];
type ReminderContext = Awaited<ReturnType<typeof readReminderContext>>;

export function morningReminderKey(job: MorningReminderJob, date: string) {
  return `${job === "review" ? "reviewwait" : job}:${date}`;
}

const actorSelect = { id: true, role: true, active: true } as const;
const taskSelect = {
  id: true,
  ownerId: true,
  creatorId: true,
  requesterId: true,
  reviewerId: true,
  isPrivate: true,
  projectId: true,
} satisfies Prisma.TaskSelect;
type NoticeTask = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;
type NoticeType = "OVERDUE_REQUESTER" | "ESCALATED" | "REQUEST_NO_RESPONSE";

function reminderNotice(
  task: NoticeTask,
  userId: string,
  type: NoticeType,
  now: Date,
  queuePush: boolean,
  dueDate?: string,
): Prisma.NotificationCreateManyInput {
  return {
    userId,
    taskId: task.id,
    projectId: task.projectId,
    type,
    data: dueDate ? { dueDate } : {},
    dedupeKey: notificationDedupeKey(
      type,
      dueDate ? [task.id, dueDate] : [task.id],
      userId,
    ),
    createdAt: now,
    pushHeldAt: queuePush && type !== "ESCALATED" ? now : null,
  };
}

async function postNotices(
  transaction: Prisma.TransactionClient,
  data: Prisma.NotificationCreateManyInput[],
) {
  if (!data.length) return 0;
  return (
    await transaction.notification.createMany({ data, skipDuplicates: true })
  ).count;
}

async function checkOverdue(
  transaction: Prisma.TransactionClient,
  { now, date }: BusinessDay,
  { thresholds, holidays }: ReminderContext,
  queuePush: boolean,
) {
  const [tasks, management] = await Promise.all([
    transaction.task.findMany({
      where: {
        isPrivate: false,
        acceptance: "ACCEPTED",
        status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] },
        dueDate: { lte: calendarDateToStorage(date) },
        createdAt: { lte: now },
      },
      select: {
        ...taskSelect,
        dueDate: true,
        dueTime: true,
        requester: { select: actorSelect },
      },
    }),
    transaction.user.findMany({
      where: { active: true, role: { in: ["MANAGER", "EXECUTIVE", "ADMIN"] } },
      select: actorSelect,
    }),
  ]);
  const notices: Prisma.NotificationCreateManyInput[] = [];
  const escalated: { task: NoticeTask; date: string }[] = [];
  for (const task of tasks) {
    if (!task.dueDate) continue;
    const age = overdueWorkingDays(
      task.dueDate,
      task.dueTime,
      date,
      now,
      holidays,
    );
    if (age === null) continue;
    const deadline = calendarDateFromStorage(task.dueDate);
    if (
      age >= thresholds.overdueRequester &&
      task.requesterId !== task.ownerId &&
      can(task.requester, "task.read", task)
    ) {
      notices.push(
        reminderNotice(
          task,
          task.requesterId,
          "OVERDUE_REQUESTER",
          now,
          queuePush,
          deadline,
        ),
      );
    }
    if (age < thresholds.overdueEscalation) continue;
    escalated.push({ task, date: deadline });
    for (const person of management) {
      if (can(person, "overview.read") && can(person, "task.read", task)) {
        notices.push(
          reminderNotice(
            task,
            person.id,
            "ESCALATED",
            now,
            queuePush,
            deadline,
          ),
        );
      }
    }
  }

  let escalations = 0;
  if (escalated.length) {
    const history = await transaction.activity.findMany({
      where: {
        type: "ESCALATED",
        taskId: { in: escalated.map(({ task }) => task.id) },
      },
      select: { taskId: true, data: true },
    });
    const previous = new Set(
      history.flatMap(({ taskId, data }) =>
        data &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        typeof data.dueDate === "string"
          ? [`${taskId}:${data.dueDate}`]
          : [],
      ),
    );
    const data = escalated
      .filter(({ task, date }) => !previous.has(`${task.id}:${date}`))
      .map(({ task, date }) => ({
        taskId: task.id,
        projectId: task.projectId,
        type: "ESCALATED",
        data: { dueDate: date },
        createdAt: now,
      }));
    if (data.length)
      escalations = (await transaction.activity.createMany({ data })).count;
  }

  return {
    notices: await postNotices(transaction, notices),
    waiting: 0,
    escalations,
  };
}

async function checkInbox(
  transaction: Prisma.TransactionClient,
  { now, date }: BusinessDay,
  { thresholds, holidays }: ReminderContext,
  queuePush: boolean,
) {
  const tasks = await transaction.task.findMany({
    where: {
      isPrivate: false,
      acceptance: "PENDING",
      status: "TODO",
      createdAt: { lte: now },
    },
    select: {
      ...taskSelect,
      createdAt: true,
      owner: { select: actorSelect },
      requester: { select: actorSelect },
    },
  });
  const dates = await readHandoffDates(
    transaction,
    { pending: tasks.map(({ id }) => id), review: [] },
    now,
  );
  const notices: Prisma.NotificationCreateManyInput[] = [];
  let waiting = 0;
  for (const task of tasks) {
    const age = handoffWorkingDays(
      task.createdAt,
      dates.get(task.id),
      date,
      holidays,
    );
    if (
      age >= thresholds.inboxReceiver &&
      can(task.owner, "task.answerRequest", task)
    )
      waiting++;
    if (
      age >= thresholds.inboxRequester &&
      task.requesterId !== task.ownerId &&
      can(task.requester, "task.manageRequest", task)
    ) {
      notices.push(
        reminderNotice(
          task,
          task.requesterId,
          "REQUEST_NO_RESPONSE",
          now,
          queuePush,
        ),
      );
    }
  }
  return {
    notices: await postNotices(transaction, notices),
    waiting,
    escalations: 0,
  };
}

async function checkReviews(
  transaction: Prisma.TransactionClient,
  { now, date }: BusinessDay,
  { thresholds, holidays }: ReminderContext,
) {
  const tasks = await transaction.task.findMany({
    where: {
      isPrivate: false,
      acceptance: "ACCEPTED",
      status: "IN_REVIEW",
      createdAt: { lte: now },
      reviewer: { active: true },
    },
    select: {
      ...taskSelect,
      createdAt: true,
      reviewer: { select: actorSelect },
    },
  });
  const dates = await readHandoffDates(
    transaction,
    { pending: [], review: tasks.map(({ id }) => id) },
    now,
  );
  // The digest renders these waits from current work at each user's chosen time.
  const waiting = tasks.filter(
    (task) =>
      can(task.reviewer, "task.review", task) &&
      handoffWorkingDays(task.createdAt, dates.get(task.id), date, holidays) >=
        thresholds.review,
  ).length;
  return { notices: 0, waiting, escalations: 0 };
}

export async function runMorningReminder(
  database: TaskDatabase,
  job: MorningReminderJob,
  day: BusinessDay,
  { queuePush = false }: { queuePush?: boolean } = {},
) {
  const { now, date } = day;
  if (!day.workingDay || !isDue(date, "07:00", now)) return null;
  const runKey = morningReminderKey(job, date);
  const result = {
    runKey,
    recorded: false,
    notices: 0,
    waiting: 0,
    escalations: 0,
  };
  return taskTransaction(database, async (transaction) => {
    const previous = await transaction.jobRun.findUnique({
      where: { runKey },
      select: { ok: true },
    });
    if (previous && previous.ok !== false) return result;
    const context = await readReminderContext(transaction, date);
    if (!isWorkingDay(date, context.holidays)) return null;

    // Claim and finish in the same transaction as the notices and audit rows.
    if (!previous) {
      const claim = await transaction.jobRun.createMany({
        data: { job, runKey, startedAt: now },
        skipDuplicates: true,
      });
      if (!claim.count) return result;
    }
    const details = await {
      overdue: checkOverdue,
      inbox: checkInbox,
      review: checkReviews,
      stale: checkStale,
    }[job](transaction, day, context, queuePush);
    await transaction.jobRun.update({
      where: { runKey },
      data: {
        ok: true,
        finishedAt: now,
        details: previous
          ? { ...details, recoveredFromFailure: true }
          : details,
      },
    });
    return { runKey, recorded: true, ...details };
  });
}
