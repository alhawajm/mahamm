import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  taskChecklistActionSchema,
  taskCommentInputSchema,
  taskDetailEventTypes,
  taskDetailEventTypeSchema,
  type TaskChecklistResult,
  type TaskCommentResult,
  type TaskDetailDto,
  type TaskDetailEvent,
  type TaskDetailTimelineEntry,
} from "../../lib/task-detail";
import {
  taskDateSchema,
  taskDto,
  taskDtoSchema,
  taskIdentifierSchema,
} from "../../lib/tasks";
import { calendarDateFromStorage, todayInBusinessTz } from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { notify } from "../notify";
import { isInboxEvent } from "./inbox-actions";
import { taskMentionRecipients } from "./task-mentions";
import {
  appendTaskActivity,
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskDatabase,
} from "./task-transaction";
import { creatorDeleteWindowOpen } from "./tasks";

const person = { id: true, nameEn: true, nameAr: true, active: true } as const;
const project = { id: true, name: true, status: true } as const;
const checklistFields = {
  id: true,
  text: true,
  done: true,
  sortKey: true,
} as const;
const orderedChecklist = {
  select: checklistFields,
  orderBy: [{ sortKey: "asc" }, { id: "asc" }],
} satisfies Prisma.ChecklistItemFindManyArgs;
const commentFields = {
  id: true,
  body: true,
  createdAt: true,
  author: { select: person },
} satisfies Prisma.CommentSelect;

async function acceptedTask(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  id: string,
) {
  const task = await visibleTask(transaction, actor, id);
  if (task.acceptance !== "ACCEPTED") throw new TaskError("NOT_FOUND");
  return task;
}

function dataObject(data: Prisma.JsonValue) {
  return data && typeof data === "object" && !Array.isArray(data) ? data : {};
}

function timelineEvent(
  row: { id: string; data: Prisma.JsonValue; type: string; createdAt: Date },
  actor: TaskDetailEvent["actor"],
): TaskDetailEvent | null {
  const type = taskDetailEventTypeSchema.safeParse(row.type);
  if (!type.success) return null;
  const event: TaskDetailEvent = {
    kind: "event",
    id: row.id,
    type: type.data,
    createdAt: row.createdAt.toISOString(),
    actor,
  };
  const data = dataObject(row.data);
  if (event.type === "STATUS_CHANGED") {
    const status = taskDtoSchema.shape.status.safeParse(data.to);
    if (status.success) event.status = status.data;
  }
  if (event.type === "DUE_CHANGED") {
    const date = taskDateSchema.nullable().safeParse(data.to);
    if (date.success) event.dueDate = date.data;
  }
  return event;
}

async function readTimeline(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  includeSplit: boolean,
) {
  const activity = await transaction.activity.findMany({
    where: {
      taskId: task.id,
      type: {
        in: [
          ...taskDetailEventTypes.filter(
            (type) => includeSplit || type !== "SPLIT_INTO",
          ),
          "COMMENTED",
        ],
      },
    },
    select: {
      id: true,
      type: true,
      actorId: true,
      createdAt: true,
      data: true,
    },
  });
  const followUpsByEvent = new Map<string, string>();
  for (const { id, type, data } of activity) {
    if (type !== "SPLIT_INTO") continue;
    const followUp = taskIdentifierSchema.safeParse(
      dataObject(data).followUpTaskId,
    );
    if (followUp.success) followUpsByEvent.set(id, followUp.data);
  }
  const visibleFollowUps = followUpsByEvent.size
    ? new Set(
        (
          await transaction.task.findMany({
            where: {
              AND: [
                visibleTasksWhere(current),
                {
                  id: { in: [...new Set(followUpsByEvent.values())] },
                  acceptance: "ACCEPTED",
                },
              ],
            },
            select: { id: true },
          })
        ).map(({ id }) => id),
      )
    : new Set<string>();
  const ids = [
    ...new Set(activity.flatMap(({ actorId }) => (actorId ? [actorId] : []))),
  ];
  const actors = ids.length
    ? await transaction.user.findMany({
        where: { id: { in: ids } },
        select: person,
      })
    : [];
  const actorsById = new Map(actors.map((actor) => [actor.id, actor]));
  const inboxComments = activity.flatMap(({ type, data }) => {
    if (
      type !== "COMMENTED" ||
      !(isInboxEvent(data, "ASK") || isInboxEvent(data, "REPLY"))
    )
      return [];
    const { commentId } = dataObject(data);
    return typeof commentId === "string" ? [commentId] : [];
  });
  const comments = await transaction.comment.findMany({
    where: { taskId: task.id, id: { notIn: inboxComments } },
    select: commentFields,
  });
  const timeline: TaskDetailTimelineEntry[] = comments.map((entry) => ({
    ...entry,
    kind: "comment",
    createdAt: entry.createdAt.toISOString(),
  }));
  for (const row of activity) {
    const entry = timelineEvent(
      row,
      row.actorId ? (actorsById.get(row.actorId) ?? null) : null,
    );
    if (!entry) continue;
    const followUpId = followUpsByEvent.get(row.id);
    if (followUpId && visibleFollowUps.has(followUpId))
      entry.followUpTaskId = followUpId;
    timeline.push(entry);
  }
  return timeline.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export async function getTaskDetail(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  clock: Clock,
  includeSplit = true,
): Promise<TaskDetailDto> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await acceptedTask(transaction, current, id);
    const relations = await transaction.task.findUniqueOrThrow({
      where: { id: task.id, AND: [visibleTasksWhere(current)] },
      select: {
        owner: { select: person },
        requester: { select: person },
        creator: { select: person },
        reviewer: { select: person },
        project: { select: project },
        helpers: {
          select: { user: { select: person } },
          orderBy: { userId: "asc" },
        },
        checklist: orderedChecklist,
      },
    });
    const people = await transaction.user.findMany({
      where: { active: true },
      select: person,
      orderBy: [{ nameEn: "asc" }, { id: "asc" }],
    });
    const actingPerson = people.find(
      (candidate) => candidate.id === current.id,
    );
    if (!actingPerson) throw new TaskError("FORBIDDEN");
    const projects = await transaction.project.findMany({
      where: { status: "ACTIVE" },
      select: project,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const holidays = await transaction.holiday.findMany({
      select: { date: true },
      orderBy: { date: "asc" },
    });
    const timeline = await readTimeline(
      transaction,
      current,
      task,
      includeSplit,
    );
    const closed = timeline.findLast(
      (entry) =>
        entry.kind === "event" &&
        ((task.status === "DONE" &&
          entry.type === "STATUS_CHANGED" &&
          entry.status === "DONE") ||
          (task.status === "DROPPED" && entry.type === "DROPPED")),
    );
    return {
      task: taskDto(task),
      actor: actingPerson,
      people,
      projects,
      owner: relations.owner,
      requester: relations.requester,
      creator: relations.creator,
      reviewer: relations.reviewer,
      project: relations.project,
      helpers: relations.helpers.map(({ user }) => user),
      now: now.toISOString(),
      today: todayInBusinessTz(now),
      holidays: holidays.map(({ date }) => calendarDateFromStorage(date)),
      closedBy: closed?.kind === "event" ? closed.actor : null,
      permissions: {
        edit: can(current, "task.edit", task),
        delete:
          can(current, "task.delete", task) &&
          (await creatorDeleteWindowOpen(transaction, task, now)) === true,
        transition: can(current, "task.transition", task),
        review: can(current, "task.review", task),
        privacy: can(current, "task.changePrivacy", task),
        changeOwner: can(current, "task.changeOwner", task),
        comment: can(current, "task.comment", task),
      },
      checklist: relations.checklist.map(({ id, text, done }) => ({
        id,
        text,
        done,
      })),
      timeline,
    };
  });
}

async function touchTask(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  now: Date,
) {
  await transaction.task.update({
    where: { id: task.id, AND: [visibleTasksWhere(actor)] },
    data: { updatedAt: now, lastActivityAt: now },
  });
}

function rank(index: number) {
  return `a0${String(index).padStart(10, "0")}V`;
}

export async function changeChecklist(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<TaskChecklistResult> {
  const parsed = taskChecklistActionSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const command = parsed.data;
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await acceptedTask(transaction, current, id);
    if (!can(current, "task.edit", task)) throw new TaskError("FORBIDDEN");
    let checklist = await transaction.checklistItem.findMany({
      where: { taskId: task.id },
      ...orderedChecklist,
    });
    const result = (lastActivityAt: Date) => ({
      checklist: checklist.map(({ id, text, done }) => ({ id, text, done })),
      lastActivityAt: lastActivityAt.toISOString(),
    });
    let itemId: string | undefined;
    if (command.action === "ADD") {
      const added = await transaction.checklistItem.create({
        data: {
          taskId: task.id,
          text: command.text,
          sortKey: checklist.length ? `${checklist.at(-1)?.sortKey}V` : rank(0),
        },
        select: checklistFields,
      });
      itemId = added.id;
      checklist.push(added);
    } else if (command.action === "TOGGLE") {
      const item = checklist.find(({ id }) => id === command.itemId);
      if (!item) throw new TaskError("NOT_FOUND");
      if (item.done === command.done) return result(task.lastActivityAt);
      await transaction.checklistItem.update({
        where: { id: item.id, taskId: task.id },
        data: { done: command.done },
      });
      item.done = command.done;
      itemId = item.id;
    } else {
      const byId = new Map(checklist.map((item) => [item.id, item]));
      const ordered = command.itemIds.flatMap((itemId) => {
        const item = byId.get(itemId);
        return item ? [item] : [];
      });
      if (
        ordered.length !== checklist.length ||
        ordered.length !== command.itemIds.length
      )
        throw new TaskError("CONFLICT");
      if (ordered.every((item, index) => item.id === checklist[index].id))
        return result(task.lastActivityAt);
      for (const [index, item] of ordered.entries()) {
        const sortKey = rank(index);
        if (item.sortKey !== sortKey)
          await transaction.checklistItem.update({
            where: { id: item.id, taskId: task.id },
            data: { sortKey },
          });
      }
      checklist = ordered;
    }
    await touchTask(transaction, current, task, now);
    await appendTaskActivity(transaction, current, task, now, [
      {
        type: "CHECKLIST_CHANGED",
        data: { action: command.action, ...(itemId ? { itemId } : {}) },
      },
    ]);
    return result(now);
  });
}

export async function addTaskComment(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<TaskCommentResult> {
  const parsed = taskCommentInputSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await acceptedTask(transaction, current, id);
    if (!can(current, "task.comment", task)) throw new TaskError("FORBIDDEN");
    const recipients = await taskMentionRecipients(
      transaction,
      current,
      task,
      parsed.data.mentionIds,
    );
    const comment = await transaction.comment.create({
      data: {
        taskId: task.id,
        authorId: current.id,
        body: parsed.data.body,
        createdAt: now,
      },
      select: commentFields,
    });
    await touchTask(transaction, current, task, now);
    await appendTaskActivity(transaction, current, task, now, [
      { type: "COMMENTED", data: { commentId: comment.id } },
    ]);
    await notify(transaction, current, task, now, {
      type: "COMMENT",
      commentId: comment.id,
      mentionIds: recipients,
    });
    return {
      comment: { ...comment, kind: "comment", createdAt: now.toISOString() },
      lastActivityAt: now.toISOString(),
    };
  });
}
