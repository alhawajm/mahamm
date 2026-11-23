import { headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { TeamDirectory } from "../../../features/team/team-screen";
import type { TeamDirectoryDto } from "../../../lib/team";
import { requireCompletedEntry } from "../../../server/entry-context";
import { requestClock } from "../../../server/request-clock";
import { listTeam } from "../../../server/services/team";
import { TaskError } from "../../../server/services/task-transaction";

export default async function TeamPage() {
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../../server/db");
  let data: TeamDirectoryDto | undefined;
  try {
    data = await listTeam(db, actor, requestClock(await headers()));
  } catch (error) {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
  }
  return (
    <TeamDirectory
      actorId={actor.id}
      actorRole={actor.role}
      initialData={data}
    />
  );
}
