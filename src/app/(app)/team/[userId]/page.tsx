import { headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";
import { TeamPersonScreen } from "../../../../features/team/team-screen";
import type { TeamPersonDto } from "../../../../lib/team";
import { requireCompletedEntry } from "../../../../server/entry-context";
import { requestClock } from "../../../../server/request-clock";
import { getTeamPerson } from "../../../../server/services/team";
import { TaskError } from "../../../../server/services/task-transaction";

export default async function PersonPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { actor } = await requireCompletedEntry();
  const { userId } = await params;
  const { db } = await import("../../../../server/db");
  let data: TeamPersonDto | undefined;
  try {
    data = await getTeamPerson(
      db,
      actor,
      userId,
      requestClock(await headers()),
    );
  } catch (error) {
    if (error instanceof TaskError) {
      if (error.code === "UNAUTHENTICATED") redirect("/sign-in");
      if (error.code === "FORBIDDEN") forbidden();
      if (error.code === "NOT_FOUND") notFound();
    }
  }
  return (
    <TeamPersonScreen
      actorId={actor.id}
      actorRole={actor.role}
      userId={userId}
      initialData={data}
    />
  );
}
