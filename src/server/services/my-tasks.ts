import type { Prisma } from "../../generated/prisma/client";
import type { MyTasks } from "../../lib/my-tasks";
import { calendarDateFromStorage } from "../../lib/time";
import { visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  taskActor,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const taskFields = {
  id: true,
  title: true,
  status: true,
  dueDate: true,
  dueTime: true,
  isPrivate: true,
  isBlocked: true,
  blockedReason: true,
  project: { select: { name: true } },
} satisfies Prisma.TaskSelect;

const notePreviewLength = 240;

function notePreview(body: string) {
  const compact = body.trim().replace(/\s+/gu, " ");
  const characters = [...compact];
  return characters.length > notePreviewLength
    ? `${characters
        .slice(0, notePreviewLength - 1)
        .join("")
        .trimEnd()}…`
    : compact;
}

async function latestTaskNotes(
  transaction: Prisma.TransactionClient,
  taskIds: string[],
) {
  // Pick one note per already-authorized task in Postgres before reading bodies.
  // Request clarification remains in Inbox after acceptance or reassignment.
  const comments = await transaction.$queryRaw<
    {
      taskId: string;
      body: string;
      createdAt: Date;
      nameEn: string;
      nameAr: string | null;
      active: boolean;
    }[]
  >`
    WITH latest AS (
      SELECT DISTINCT ON (comment."taskId") comment."id"
      FROM "Comment" AS comment
      WHERE comment."taskId" = ANY(${taskIds}::text[])
        AND NOT EXISTS (
          SELECT 1
          FROM "Activity" AS activity
          WHERE activity."taskId" = comment."taskId"
            AND activity."type" = 'COMMENTED'
            AND activity."data" ->> 'action' IN ('ASK', 'REPLY')
            AND activity."data" -> 'commentId' = to_jsonb(comment."id")
        )
      ORDER BY comment."taskId", comment."createdAt" DESC, comment."id" DESC
    )
    SELECT comment."taskId", comment."body", comment."createdAt",
      author."nameEn", author."nameAr", author."active"
    FROM latest
    JOIN "Comment" AS comment ON comment."id" = latest."id"
    JOIN "User" AS author ON author."id" = comment."authorId"
  `;
  return new Map(
    comments.map(({ taskId, body, createdAt, ...author }) => [
      taskId,
      { body: notePreview(body), createdAt: createdAt.toISOString(), author },
    ]),
  );
}

export function getMyTasks(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
): Promise<MyTasks> {
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const rows = await transaction.task.findMany({
      where: {
        AND: [
          visibleTasksWhere(current),
          { ownerId: current.id, acceptance: "ACCEPTED" },
        ],
      },
      select: taskFields,
      orderBy: [{ dueDate: "asc" }, { dueTime: "asc" }, { id: "asc" }],
    });
    if (rows.length === 0) return { actorId: current.id, tasks: [] };
    const notes = await latestTaskNotes(
      transaction,
      rows.map(({ id }) => id),
    );

    return {
      actorId: current.id,
      tasks: rows.map(({ dueDate, ...task }) => ({
        ...task,
        dueDate: dueDate ? calendarDateFromStorage(dueDate) : null,
        latestNote: notes.get(task.id) ?? null,
      })),
    };
  });
}
