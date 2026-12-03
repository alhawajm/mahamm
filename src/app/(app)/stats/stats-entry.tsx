import { headers } from "next/headers";
import { forbidden, notFound, redirect } from "next/navigation";
import { PersonalStatsScreen } from "../../../features/stats/personal-stats-screen";
import type { PersonalStatsData } from "../../../lib/personal-stats";
import { requireCompletedEntry } from "../../../server/entry-context";
import { requestClock } from "../../../server/request-clock";
import { readPersonalStats } from "../../../server/services/personal-stats";
import { TaskError } from "../../../server/services/task-transaction";

export async function renderPersonalStats(userId?: string) {
  const { actor } = await requireCompletedEntry();
  const subjectId = userId ?? actor.id;
  const { db } = await import("../../../server/db");
  let initialData: PersonalStatsData | undefined;
  try {
    initialData = await readPersonalStats(
      db,
      actor,
      subjectId,
      requestClock(await headers()),
    );
  } catch (error) {
    if (!(error instanceof TaskError)) throw error;
    if (error.code === "UNAUTHENTICATED") redirect("/sign-in");
    if (error.code === "FORBIDDEN") forbidden();
    if (error.code === "INVALID_INPUT" || error.code === "NOT_FOUND")
      notFound();
    if (error.code !== "UNAVAILABLE" && error.code !== "CONFLICT") throw error;
  }
  return (
    <PersonalStatsScreen
      actorId={actor.id}
      subjectId={subjectId}
      initialData={initialData}
    />
  );
}
