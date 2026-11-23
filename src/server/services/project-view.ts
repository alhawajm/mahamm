import { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  projectViewDtoSchema,
  type ProjectViewDto,
} from "../../lib/project-view";
import { can, type Actor } from "../auth/permissions";
import { ProjectError, projectInstant } from "./project-transaction";

type ProjectViewDatabase = Pick<Prisma.TransactionClient, "user">;

function ownAccount(actor: Actor | null | undefined) {
  if (!actor) throw new ProjectError("UNAUTHENTICATED");
  if (!can(actor, "preferences.update", { userId: actor.id }))
    throw new ProjectError("FORBIDDEN");
  return { id: actor.id, active: true };
}

export async function getOwnProjectView(
  database: ProjectViewDatabase,
  actor: Actor | null | undefined,
): Promise<ProjectViewDto> {
  const preference = await database.user.findUnique({
    where: ownAccount(actor),
    select: { projectView: true },
  });
  if (!preference) throw new ProjectError("FORBIDDEN");
  return preference;
}

export async function updateOwnProjectView(
  database: ProjectViewDatabase,
  actor: Actor | null | undefined,
  input: unknown,
  clock: Clock,
): Promise<ProjectViewDto> {
  const where = ownAccount(actor);
  const parsed = projectViewDtoSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const updatedAt = projectInstant(clock);
  try {
    return await database.user.update({
      where,
      data: { projectView: parsed.data.projectView, updatedAt },
      select: { projectView: true },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    )
      throw new ProjectError("CONFLICT");
    throw error;
  }
}
