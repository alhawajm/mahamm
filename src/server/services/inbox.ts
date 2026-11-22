import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import type { InboxCard, InboxDto } from "../../lib/inbox";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { canMergeInto, isInboxEvent } from "./inbox-actions";
import {
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const person = { id: true, nameEn: true, nameAr: true } as const;
const selection = {
  id: true,
  title: true,
  ownerId: true,
  creatorId: true,
  requesterId: true,
  isPrivate: true,
  createdAt: true,
  acceptance: true,
  status: true,
  dueDate: true,
  dueTime: true,
  declineReason: true,
  declineNote: true,
  dropReason: true,
  duplicateOfId: true,
  owner: { select: person },
  requester: { select: { ...person, role: true } },
  project: { select: { id: true, name: true } },
  comments: {
    select: {
      id: true,
      body: true,
      createdAt: true,
      author: { select: person },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
} satisfies Prisma.TaskSelect;
type Row = Prisma.TaskGetPayload<{ select: typeof selection }>;

export function receivingRequestsWhere(actor: Actor): Prisma.TaskWhereInput {
  return {
    AND: [
      visibleTasksWhere(actor),
      { ownerId: actor.id, acceptance: "PENDING", status: "TODO" },
    ],
  };
}

const openStatuses = ["TODO", "IN_PROGRESS", "IN_REVIEW"] as const;
const chronological = [
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.TaskOrderByWithRelationInput[];

export async function getInbox(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  clock: Clock,
): Promise<InboxDto> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  const start = startOfWorkWeek(today);
  const end = endOfWorkWeek(today);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const visible = visibleTasksWhere(current);
    const selfTaken = await transaction.activity.findMany({
      where: {
        actorId: current.id,
        type: "ACCEPTED",
        data: { path: ["action"], equals: "TAKE" },
      },
      select: { taskId: true },
    });
    const [received, sent, holidays, people, candidates, deadlines] =
      await Promise.all([
        transaction.task.findMany({
          where: receivingRequestsWhere(current),
          select: selection,
          orderBy: chronological,
        }),
        transaction.task.findMany({
          where: {
            AND: [
              visible,
              { OR: [{ requesterId: current.id }, { creatorId: current.id }] },
              {
                OR: [
                  { acceptance: { not: "ACCEPTED" } },
                  {
                    NOT: {
                      ownerId: { equals: transaction.task.fields.creatorId },
                    },
                  },
                  {
                    NOT: {
                      ownerId: { equals: transaction.task.fields.requesterId },
                    },
                  },
                  {
                    id: {
                      in: selfTaken.flatMap(({ taskId }) =>
                        taskId ? [taskId] : [],
                      ),
                    },
                  },
                ],
              },
            ],
          },
          select: selection,
          orderBy: chronological,
        }),
        transaction.holiday.findMany({
          select: { date: true },
          orderBy: { date: "asc" },
        }),
        transaction.user.findMany({
          where: { active: true },
          select: person,
          orderBy: [{ nameEn: "asc" }, { id: "asc" }],
        }),
        transaction.task.findMany({
          where: {
            AND: [
              visible,
              {
                isPrivate: false,
                acceptance: "ACCEPTED",
                status: { in: [...openStatuses] },
              },
            ],
          },
          select: {
            id: true,
            title: true,
            ownerId: true,
            creatorId: true,
            requesterId: true,
            isPrivate: true,
            status: true,
            acceptance: true,
          },
          orderBy: chronological,
        }),
        transaction.task.findMany({
          where: {
            AND: [
              visible,
              {
                ownerId: current.id,
                acceptance: "ACCEPTED",
                status: { in: [...openStatuses] },
                dueDate: {
                  lte: calendarDateToStorage(today > end ? today : end),
                },
              },
            ],
          },
          select: { dueDate: true, dueTime: true },
        }),
      ]);
    const duplicates = sent.flatMap(({ duplicateOfId }) =>
      duplicateOfId ? [duplicateOfId] : [],
    );
    const requestIds = [...new Set([...received, ...sent].map(({ id }) => id))];
    const [targets, history] = await Promise.all([
      duplicates.length
        ? transaction.task.findMany({
            where: { AND: [visible, { id: { in: duplicates } }] },
            select: { id: true, title: true },
          })
        : [],
      requestIds.length
        ? transaction.activity.findMany({
            where: {
              taskId: { in: requestIds },
              type: { in: ["COMMENTED", "OWNER_CHANGED", "MERGED"] },
            },
            select: { actorId: true, taskId: true, type: true, data: true },
          })
        : [],
    ]);
    const titles = new Map(targets.map(({ id, title }) => [id, title]));
    const historyByTask = Map.groupBy(history, ({ taskId }) => taskId);
    function card(row: Row): InboxCard {
      const events = historyByTask.get(row.id) ?? [];
      const requestCycle = events.filter(
        ({ type, data }) =>
          type === "OWNER_CHANGED" && isInboxEvent(data, "REASSIGN"),
      ).length;
      const merged =
        row.duplicateOfId !== null ||
        events.some(({ type }) => type === "MERGED");
      const messageIds = new Set(
        events.flatMap(({ type, data }) => {
          if (
            type === "COMMENTED" &&
            (isInboxEvent(data, "ASK") || isInboxEvent(data, "REPLY")) &&
            data &&
            typeof data === "object" &&
            "commentId" in data
          )
            return [data.commentId];
          return [];
        }),
      );
      return {
        id: row.id,
        title: row.title,
        owner: row.owner,
        requester: {
          id: row.requester.id,
          nameEn: row.requester.nameEn,
          nameAr: row.requester.nameAr,
        },
        fromChairman: row.requester.role === "EXECUTIVE",
        createdAt: row.createdAt.toISOString(),
        dueDate: row.dueDate ? calendarDateFromStorage(row.dueDate) : null,
        dueTime: row.dueTime,
        project: row.project,
        outcome:
          row.status === "DROPPED" && row.acceptance !== "ACCEPTED"
            ? merged
              ? "MERGED"
              : "CANCELLED"
            : row.acceptance,
        declineReason: row.declineReason,
        declineNote: row.declineNote,
        dropReason: merged ? null : row.dropReason,
        mergedInto: row.duplicateOfId
          ? (titles.get(row.duplicateOfId) ?? null)
          : null,
        canCancel:
          row.status === "TODO" &&
          row.acceptance !== "ACCEPTED" &&
          can(current, "task.cancel", row),
        canRecover:
          row.status === "TODO" &&
          row.acceptance === "DECLINED" &&
          can(current, "task.manageRequest", row),
        canReply:
          row.status === "TODO" &&
          row.acceptance === "PENDING" &&
          can(current, "task.manageRequest", row) &&
          events.some(
            ({ actorId, type, data }) =>
              actorId === row.ownerId &&
              type === "COMMENTED" &&
              isInboxEvent(data, "ASK", requestCycle),
          ),
        comments: row.comments
          .filter(({ id }) => messageIds.has(id))
          .map((comment) => ({
            ...comment,
            createdAt: comment.createdAt.toISOString(),
          })),
      };
    }
    return {
      now: now.toISOString(),
      today,
      defaultDueDate: end,
      holidays: holidays.map(({ date }) => calendarDateFromStorage(date)),
      workloadCount: deadlines.filter(({ dueDate, dueTime }) => {
        if (!dueDate) return false;
        const date = calendarDateFromStorage(dueDate);
        return (
          (date >= start && date <= end) || deadlineInstant(date, dueTime) < now
        );
      }).length,
      received: received
        .map(card)
        .sort((a, b) => Number(b.fromChairman) - Number(a.fromChairman)),
      sent: sent.map(card),
      people,
      mergeTargets: received.length
        ? candidates
            .filter((task) => canMergeInto(current, task))
            .map(({ id, title }) => ({ id, title }))
        : [],
    };
  });
}
