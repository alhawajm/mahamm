import type { Prisma } from "../../generated/prisma/client";
import { can, type Actor, type TaskResource } from "../auth/permissions";
import { TaskError } from "./task-transaction";

/** Resolve only explicit selections; a name in prose does not notify anyone. */
export async function taskMentionRecipients(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: TaskResource,
  selected: readonly string[] | undefined,
): Promise<string[]> {
  const ids = [...new Set(selected)].filter((id) => id !== actor.id);
  if (!ids.length) return [];
  const people = await transaction.user.findMany({
    where: { id: { in: ids }, active: true },
    select: { id: true, active: true, role: true },
  });
  if (
    people.length !== ids.length ||
    people.some((person) => !can(person, "task.read", task))
  )
    throw new TaskError("INVALID_INPUT");
  return ids;
}
