import type { Prisma } from "../../generated/prisma/client";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";

export interface ShellData {
  readonly pendingInboxCount: number;
  readonly pinnedProjects: readonly {
    readonly id: string;
    readonly name: string;
  }[];
}
export type ShellDatabase = Pick<
  Prisma.TransactionClient,
  "task" | "projectPin" | "project"
>;

export class ShellAccessError extends Error {
  constructor() {
    super("FORBIDDEN");
    this.name = "ShellAccessError";
  }
}

/** A project stub reads only its active, company-visible navigation heading. */
export async function readProjectHeading(
  database: ShellDatabase,
  actor: Actor | null | undefined,
  id: string,
): Promise<{ id: string; name: string } | null> {
  if (!can(actor, "project.read")) throw new ShellAccessError();
  if (!id.trim()) return null;
  return database.project.findUnique({
    where: { id, status: "ACTIVE" },
    select: { id: true, name: true },
  });
}

/** Counts and navigation labels are scoped to the current active actor. */
export async function readShellData(
  database: ShellDatabase,
  actor: Actor | null | undefined,
): Promise<ShellData> {
  if (!actor || !can(actor, "team.read") || !can(actor, "project.read"))
    throw new ShellAccessError();
  const [pendingInboxCount, pins] = await Promise.all([
    database.task.count({
      where: {
        AND: [
          visibleTasksWhere(actor),
          { ownerId: actor.id, acceptance: "PENDING", status: "TODO" },
        ],
      },
    }),
    database.projectPin.findMany({
      where: { userId: actor.id, project: { status: "ACTIVE" } },
      select: { project: { select: { id: true, name: true } } },
      orderBy: [{ project: { name: "asc" } }, { projectId: "asc" }],
    }),
  ]);
  return {
    pendingInboxCount,
    pinnedProjects: pins.map(({ project }) => project),
  };
}
