import type { Prisma } from "../../generated/prisma/client";
import { inboxOutcome } from "../../lib/inbox";
import type { MyRequest, MyRequests } from "../../lib/my-requests";
import { calendarDateFromStorage } from "../../lib/time";
import { visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  taskActor,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const requestSelection = {
  id: true,
  title: true,
  ownerId: true,
  creatorId: true,
  duplicateOfId: true,
  acceptance: true,
  status: true,
  isBlocked: true,
  dueDate: true,
  dueTime: true,
  owner: { select: { id: true, nameEn: true, nameAr: true } },
  project: { select: { id: true, name: true } },
} satisfies Prisma.TaskSelect;

export function getMyRequests(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
): Promise<MyRequests> {
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const rows = await transaction.task.findMany({
      where: {
        AND: [visibleTasksWhere(current), { requesterId: current.id }],
      },
      select: requestSelection,
      orderBy: [
        { dueDate: { sort: "asc", nulls: "last" } },
        { dueTime: { sort: "asc", nulls: "last" } },
        { createdAt: "desc" },
        { id: "asc" },
      ],
    });
    const possiblePersonalTasks = new Set(
      rows.flatMap(({ id, ownerId, creatorId, acceptance }) =>
        acceptance === "ACCEPTED" &&
        ownerId === current.id &&
        creatorId === current.id
          ? [id]
          : [],
      ),
    );
    const possibleMerges = rows.flatMap(
      ({ id, acceptance, status, duplicateOfId }) =>
        acceptance !== "ACCEPTED" && status === "DROPPED" && !duplicateOfId
          ? [id]
          : [],
    );
    const history = await transaction.activity.findMany({
      where: {
        OR: [
          {
            taskId: { in: [...possiblePersonalTasks] },
            type: { in: ["ACCEPTED", "OWNER_CHANGED"] },
          },
          { taskId: { in: possibleMerges }, type: "MERGED" },
        ],
      },
      select: { taskId: true, type: true },
      distinct: ["taskId", "type"],
    });
    const merged = new Set<string>();
    for (const { taskId, type } of history) {
      if (taskId === null) continue;
      if (type === "MERGED") merged.add(taskId);
      else possiblePersonalTasks.delete(taskId);
    }

    // Keep requests later taken back or handed back to their requester.
    // Both history lookups above are limited to this viewer's visible work.
    return {
      actorId: current.id,
      items: rows.flatMap((row): MyRequest[] => {
        if (possiblePersonalTasks.has(row.id)) return [];
        const {
          id,
          title,
          owner,
          project,
          dueDate,
          dueTime,
          acceptance,
          status,
          isBlocked,
          duplicateOfId,
        } = row;
        return [
          {
            id,
            title,
            owner,
            project,
            dueDate: dueDate ? calendarDateFromStorage(dueDate) : null,
            dueTime,
            state:
              acceptance === "ACCEPTED"
                ? { kind: "task", status, isBlocked }
                : {
                    kind: "request",
                    outcome: inboxOutcome(
                      acceptance,
                      status,
                      duplicateOfId !== null || merged.has(id),
                    ),
                  },
          },
        ];
      }),
    };
  });
}
