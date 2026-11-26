import { z } from "zod";
import type { Role, Task } from "../generated/prisma/client";
import { taskDateSchema, taskIdentifierSchema } from "./tasks";
import {
  calendarDateFromStorage,
  calendarWeekday,
  deadlineInstant,
  todayInBusinessTz,
} from "./time";

const sectionOrder = [
  "requests",
  "review",
  "overdue",
  "today",
  "rollovers",
] as const;
type DigestSectionKind = (typeof sectionOrder)[number];

export const dailyDigestActorHeader = "x-mahamm-digest-actor";
export const dailyDigestAnchorId = "daily-digest";
export const dailyDigestToggleId = `${dailyDigestAnchorId}-toggle`;

export const digestContentSchema = z.strictObject({
  date: taskDateSchema,
  sections: z.array(
    z.strictObject({
      kind: z.enum(sectionOrder),
      count: z.number().int().positive(),
      items: z.array(
        z.strictObject({
          id: taskIdentifierSchema,
          title: z.string(),
          waitingWorkingDays: z.number().int().nonnegative().optional(),
        }),
      ),
    }),
  ),
  remainingCount: z.number().int().nonnegative(),
});

export type DigestItem = {
  id: string;
  title: string;
  waitingWorkingDays?: number;
};
export type DigestSection = {
  kind: DigestSectionKind;
  count: number;
  items: readonly DigestItem[];
};
export type DigestContent = {
  date: string;
  sections: readonly DigestSection[];
  remainingCount: number;
};

export type DigestCandidate = Pick<
  Task,
  | "id"
  | "title"
  | "ownerId"
  | "reviewerId"
  | "status"
  | "acceptance"
  | "priority"
  | "dueDate"
  | "dueTime"
  | "createdAt"
> & { requester: { role: Role } };

type DatedCandidate = DigestCandidate & { deadlineDate: string | null };
const priorityOrder = { URGENT: 0, HIGH: 1, NORMAL: 2 };
const rowLimit = 10;

function deadlineOrder(a: DatedCandidate, b: DatedCandidate) {
  return (
    (a.deadlineDate ?? "").localeCompare(b.deadlineDate ?? "") ||
    (a.dueTime ?? "23:59").localeCompare(b.dueTime ?? "23:59") ||
    priorityOrder[a.priority] - priorityOrder[b.priority] ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    a.id.localeCompare(b.id)
  );
}

function requestOrder(a: DatedCandidate, b: DatedCandidate) {
  return (
    Number(b.requester.role === "EXECUTIVE") -
      Number(a.requester.role === "EXECUTIVE") ||
    b.createdAt.getTime() - a.createdAt.getTime() ||
    b.id.localeCompare(a.id)
  );
}

/** Candidates come from the recipient's current authorized task query. */
export function buildDigestContent(
  candidates: readonly DigestCandidate[],
  recipientId: string,
  now: Date,
  rolledOver: ReadonlySet<string>,
  pendingWaits?: ReadonlyMap<string, number>,
): DigestContent {
  const date = todayInBusinessTz(now);
  const sunday = calendarWeekday(date) === 0;
  const groups: Record<DigestSectionKind, DatedCandidate[]> = {
    requests: [],
    review: [],
    overdue: [],
    today: [],
    rollovers: [],
  };

  for (const task of candidates) {
    const mine = task.ownerId === recipientId;
    const deadlineDate = task.dueDate
      ? calendarDateFromStorage(task.dueDate)
      : null;
    const row = { ...task, deadlineDate };
    if (task.acceptance === "PENDING" && mine && task.status === "TODO") {
      groups.requests.push(row);
      continue;
    }
    if (
      task.acceptance !== "ACCEPTED" ||
      task.status === "DONE" ||
      task.status === "DROPPED"
    )
      continue;

    if (task.status === "IN_REVIEW" && task.reviewerId === recipientId) {
      groups.review.push(row);
    } else if (mine && deadlineDate) {
      if (deadlineInstant(deadlineDate, task.dueTime) < now) {
        groups.overdue.push(row);
      } else if (deadlineDate === date) {
        groups.today.push(row);
      }
    }
    if (sunday && mine && rolledOver.has(task.id)) groups.rollovers.push(row);
  }

  const seen = new Set<string>();
  const sections: DigestSection[] = [];
  let listed = 0;
  for (const kind of sectionOrder) {
    const group = groups[kind];
    if (!group.length) continue;
    group.sort(kind === "requests" ? requestOrder : deadlineOrder);

    const items: DigestItem[] = [];
    for (const { id, title } of group) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (listed >= rowLimit) continue;
      const waitingWorkingDays =
        kind === "requests" || kind === "review"
          ? pendingWaits?.get(id)
          : undefined;
      items.push(
        waitingWorkingDays === undefined
          ? { id, title }
          : { id, title, waitingWorkingDays },
      );
      listed++;
    }
    sections.push({ kind, count: group.length, items });
  }
  return { date, sections, remainingCount: seen.size - listed };
}
