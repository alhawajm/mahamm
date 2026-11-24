import { Prisma } from "../../generated/prisma/client";
import { normalizeForMatch } from "../../lib/capture/normalize";
import type { SearchInput, SearchRecent, SearchResult } from "../../lib/search";
import { visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  taskActor,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const limit = 8;
const taskSelect = {
  id: true,
  title: true,
  status: true,
  isBlocked: true,
  project: { select: { id: true, name: true } },
} satisfies Prisma.TaskSelect;
const projectSelect = {
  id: true,
  name: true,
  status: true,
} satisfies Prisma.ProjectSelect;
const personSelect = {
  id: true,
  nameEn: true,
  nameAr: true,
} satisfies Prisma.UserSelect;
type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;
const newest = [{ updatedAt: "desc" }, { id: "asc" }] as const;

function taskDto({
  isBlocked,
  ...task
}: TaskRow): SearchResult["tasks"][number] {
  return { ...task, blocked: isBlocked };
}

function orderByIds<T extends { id: string }>(
  rows: readonly T[],
  ids: readonly string[],
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}

function recentIds(recent: SearchRecent[], kind: SearchRecent["kind"]) {
  return [
    ...new Set(recent.filter((item) => item.kind === kind).map(({ id }) => id)),
  ];
}

async function findTasksByIds(
  transaction: Prisma.TransactionClient,
  scope: Prisma.TaskWhereInput,
  ids: string[],
) {
  if (!ids.length) return [];
  const tasks = await transaction.task.findMany({
    where: { AND: [scope, { id: { in: ids } }] },
    select: taskSelect,
  });
  return orderByIds(tasks, ids);
}

async function findProjectsByIds(
  transaction: Prisma.TransactionClient,
  ids: string[],
) {
  if (!ids.length) return [];
  const projects = await transaction.project.findMany({
    where: { id: { in: ids } },
    select: projectSelect,
  });
  return orderByIds(projects, ids);
}

async function resolveRecent(
  transaction: Prisma.TransactionClient,
  scope: Prisma.TaskWhereInput,
  recent: SearchRecent[],
): Promise<SearchResult> {
  const tasks = await findTasksByIds(
    transaction,
    scope,
    recentIds(recent, "task"),
  );
  const projects = await findProjectsByIds(
    transaction,
    recentIds(recent, "project"),
  );
  const ids = recentIds(recent, "person");
  const people = ids.length
    ? await transaction.user.findMany({
        where: { id: { in: ids }, active: true },
        select: personSelect,
      })
    : [];
  return {
    tasks: tasks.map(taskDto),
    projects,
    people: orderByIds(people, ids),
  };
}

function oneEditApart(first: string, second: string) {
  const [shorter, longer] =
    first.length <= second.length ? [first, second] : [second, first];
  if (longer.length - shorter.length > 1) return false;
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index++;
  if (index === shorter.length) return true;
  const sameLength = shorter.length === longer.length;
  if (shorter.slice(index + Number(sameLength)) === longer.slice(index + 1))
    return true;
  return (
    sameLength &&
    index + 1 < shorter.length &&
    shorter[index] === longer[index + 1] &&
    shorter[index + 1] === longer[index] &&
    shorter.slice(index + 2) === longer.slice(index + 2)
  );
}

function personMatch(name: string | null, query: string, fuzzy: boolean) {
  if (!name) return 0;
  const normalized = normalizeForMatch(name);
  if (normalized === query) return 4;
  if (normalized.startsWith(query)) return 3;
  if (normalized.includes(query)) return 2;
  return fuzzy &&
    normalized
      .split(/[^\p{L}\p{N}]+/u)
      .some((word) => oneEditApart(query, word))
    ? 1
    : 0;
}

function fuzzyTaskIds(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  query: string,
  existing: readonly string[],
) {
  // Bound the indexed scan to accepted, currently visible candidates before ranking.
  // Only IDs leave the raw query, and hydration applies visibleTasksWhere again.
  return transaction.$queryRaw<{ id: string }[]>`
    SELECT "id"
    FROM "Task"
    WHERE "acceptance" = 'ACCEPTED'
      AND (NOT "isPrivate" OR "ownerId" = ${actor.id})
      AND "searchText" %> ${query}
      ${existing.length ? Prisma.sql`AND "id" NOT IN (${Prisma.join(existing)})` : Prisma.empty}
    ORDER BY word_similarity(${query}, "searchText") DESC, "updatedAt" DESC, "id" ASC
    LIMIT ${limit - existing.length}
  `;
}

function fuzzyProjectIds(
  transaction: Prisma.TransactionClient,
  query: string,
  existing: readonly string[],
) {
  return transaction.$queryRaw<{ id: string }[]>`
    SELECT "id"
    FROM "Project"
    WHERE "searchText" %> ${query}
      ${existing.length ? Prisma.sql`AND "id" NOT IN (${Prisma.join(existing)})` : Prisma.empty}
    ORDER BY word_similarity(${query}, "searchText") DESC, "updatedAt" DESC, "id" ASC
    LIMIT ${limit - existing.length}
  `;
}

async function search(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  scope: Prisma.TaskWhereInput,
  query: string,
): Promise<SearchResult> {
  const literal = query.replace(/[\\%_]/g, "\\$&");
  const fuzzy = literal === query && /[\p{L}\p{N}]{3}/u.test(query);
  const directory = await transaction.user.findMany({
    where: { active: true },
    select: personSelect,
    orderBy: [{ nameEn: "asc" }, { id: "asc" }],
  });
  const people = directory
    .map((person) => ({
      person,
      score: Math.max(
        personMatch(person.nameEn, query, fuzzy),
        personMatch(person.nameAr, query, fuzzy),
      ),
    }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .map(({ person }) => person);

  const tasks = await transaction.task.findMany({
    where: {
      AND: [
        scope,
        {
          OR: [
            { ownerId: { in: people.map(({ id }) => id) } },
            { searchText: { contains: literal } },
          ],
        },
      ],
    },
    select: taskSelect,
    orderBy: [...newest],
    take: limit,
  });
  const projects = await transaction.project.findMany({
    where: { searchText: { contains: literal } },
    select: projectSelect,
    orderBy: [...newest],
    take: limit,
  });

  if (fuzzy && (tasks.length < limit || projects.length < limit)) {
    // A transaction-local threshold lets the indexed lookup recover short typos.
    await transaction.$executeRaw`SET LOCAL pg_trgm.word_similarity_threshold = '0.4'`;
    if (tasks.length < limit) {
      const hits = await fuzzyTaskIds(
        transaction,
        actor,
        query,
        tasks.map(({ id }) => id),
      );
      tasks.push(
        ...(await findTasksByIds(
          transaction,
          scope,
          hits.map(({ id }) => id),
        )),
      );
    }
    if (projects.length < limit) {
      const hits = await fuzzyProjectIds(
        transaction,
        query,
        projects.map(({ id }) => id),
      );
      projects.push(
        ...(await findProjectsByIds(
          transaction,
          hits.map(({ id }) => id),
        )),
      );
    }
  }

  return {
    tasks: tasks.map(taskDto),
    projects,
    people: people.slice(0, limit),
  };
}

export function getSearchResults(
  database: TaskDatabase,
  actor: Actor | null,
  input: SearchInput,
): Promise<SearchResult> {
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const scope: Prisma.TaskWhereInput = {
      AND: [visibleTasksWhere(current), { acceptance: "ACCEPTED" }],
    };
    if ("recent" in input)
      return resolveRecent(transaction, scope, input.recent);
    const query = normalizeForMatch(input.query).trim();
    if (!query) return { tasks: [], projects: [], people: [] };
    return search(transaction, current, scope, query);
  });
}
