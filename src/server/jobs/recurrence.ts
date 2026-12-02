import { randomUUID } from "node:crypto";
import type { Prisma, Recurrence } from "../../generated/prisma/client";
import { normalizeForMatch } from "../../lib/capture/normalize";
import {
  nextRecurrenceNominalDate,
  recurrenceCandidatesThrough,
  recurrenceNominalHorizon,
  type recurrenceRunWindow,
} from "../../lib/recurrence-calendar";
import { taskCreateInputSchema } from "../../lib/tasks";
import { calendarDateFromStorage, calendarDateToStorage } from "../../lib/time";
import {
  TaskError,
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";

export const recurrenceJob = "recurrence";

async function materializeSeries(
  transaction: Prisma.TransactionClient,
  series: Recurrence,
  horizon: string,
  holidays: ReadonlySet<string>,
  now: Date,
) {
  const nextDate = calendarDateFromStorage(series.nextDate);
  const candidates = [
    ...recurrenceCandidatesThrough(nextDate, horizon, series, holidays),
  ];
  const last = candidates.at(-1);
  if (!last) return 0;

  const published = await transaction.recurrenceOccurrence.findMany({
    where: {
      recurrenceId: series.id,
      OR: [
        {
          nominalDate: {
            gte: series.nextDate,
            lte: calendarDateToStorage(horizon),
          },
        },
        {
          dueDate: {
            in: [...new Set(candidates.map(({ dueDate }) => dueDate))].map(
              calendarDateToStorage,
            ),
          },
        },
      ],
    },
    orderBy: { nominalDate: "asc" },
    select: { nominalDate: true, dueDate: true, taskId: true },
  });
  const publishedDates = new Set(
    published.map(({ nominalDate }) => calendarDateFromStorage(nominalDate)),
  );
  const taskForDueDate = new Map<string, string>();
  for (const receipt of published) {
    const dueDate = calendarDateFromStorage(receipt.dueDate);
    if (!taskForDueDate.has(dueDate))
      taskForDueDate.set(dueDate, receipt.taskId);
  }

  const claims: Prisma.RecurrenceOccurrenceCreateManyInput[] = [];
  const newTasks: { id: string; dueDate: Date }[] = [];
  for (const { nominalDate, dueDate } of candidates) {
    if (publishedDates.has(nominalDate)) continue;
    let taskId = taskForDueDate.get(dueDate);
    const storedDue = calendarDateToStorage(dueDate);
    if (!taskId) {
      taskId = randomUUID();
      taskForDueDate.set(dueDate, taskId);
      newTasks.push({ id: taskId, dueDate: storedDue });
    }
    claims.push({
      recurrenceId: series.id,
      nominalDate: calendarDateToStorage(nominalDate),
      dueDate: storedDue,
      taskId,
      createdAt: now,
    });
  }

  // An earlier receipt's task may have been changed or deleted. Its date and task ID still reserve the slot.
  if (claims.length) {
    const saved = await transaction.recurrenceOccurrence.createMany({
      data: claims,
      skipDuplicates: true,
    });
    if (saved.count !== claims.length) throw new TaskError("CONFLICT");
  }
  if (newTasks.length) {
    const template = taskCreateInputSchema.safeParse({
      title: series.title,
      checklist: series.checklist,
    });
    if (!template.success) throw new TaskError("INVALID_INPUT");
    const { title, checklist } = template.data;
    const searchText = normalizeForMatch(title);
    await transaction.task.createMany({
      data: newTasks.map(({ id, dueDate }) => ({
        id,
        dueDate,
        title,
        searchText,
        ownerId: series.ownerId,
        requesterId: series.ownerId,
        creatorId: series.ownerId,
        projectId: series.projectId,
        recurrenceId: series.id,
        isPrivate: series.isPrivate,
        acceptance: "ACCEPTED",
        status: "TODO",
        createdAt: now,
        updatedAt: now,
        lastActivityAt: now,
      })),
    });
    if (checklist?.length) {
      await transaction.checklistItem.createMany({
        data: newTasks.flatMap(({ id }) =>
          checklist.map((text, index) => ({
            taskId: id,
            text,
            done: false,
            sortKey: `a0${String(index).padStart(10, "0")}V`,
          })),
        ),
      });
    }
    await transaction.activity.createMany({
      data: newTasks.map(({ id }) => ({
        taskId: id,
        projectId: series.projectId,
        actorId: null,
        type: "CREATED",
        data: {},
        createdAt: now,
      })),
    });
  }

  await transaction.recurrence.update({
    where: { id: series.id },
    data: {
      nextDate: calendarDateToStorage(
        nextRecurrenceNominalDate(last.nominalDate, series),
      ),
    },
  });
  return series.isPrivate ? 0 : newTasks.length;
}

export async function runRecurrence(
  database: TaskDatabase,
  { today, now, runKey }: NonNullable<ReturnType<typeof recurrenceRunWindow>>,
) {
  const replay = { runKey, recorded: false, created: 0 };
  return taskTransaction(database, async (transaction) => {
    const previous = await transaction.jobRun.findUnique({
      where: { runKey },
      select: { ok: true },
    });
    if (previous && previous.ok !== false) return replay;

    if (!previous) {
      const claim = await transaction.jobRun.createMany({
        data: { job: recurrenceJob, runKey, startedAt: now },
        skipDuplicates: true,
      });
      if (!claim.count) return replay;
    }

    const holidayRows = await transaction.holiday.findMany({
      select: { date: true },
    });
    const holidays = new Set(
      holidayRows.map(({ date }) => calendarDateFromStorage(date)),
    );
    const horizon = recurrenceNominalHorizon(today, holidays);
    const series = await transaction.recurrence.findMany({
      where: {
        active: true,
        owner: { active: true },
        OR: [{ projectId: null }, { project: { status: "ACTIVE" } }],
        nextDate: { lte: calendarDateToStorage(horizon) },
      },
      orderBy: { id: "asc" },
    });

    let created = 0;
    for (const rule of series)
      created += await materializeSeries(
        transaction,
        rule,
        horizon,
        holidays,
        now,
      );

    await transaction.jobRun.update({
      where: { runKey },
      data: {
        ok: true,
        finishedAt: now,
        details: previous
          ? { created, recoveredFromFailure: true }
          : { created },
      },
    });
    return { runKey, recorded: true, created };
  });
}
