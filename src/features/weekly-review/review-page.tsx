import { headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import type { WeeklyReviewData } from "../../lib/weekly-review";
import { requireCompletedEntry } from "../../server/entry-context";
import { requestClock } from "../../server/request-clock";
import { TaskError } from "../../server/services/task-transaction";
import { readWeeklyReview } from "../../server/services/weekly-review";
import { WeeklyReviewView } from "./review-view";

export async function WeeklyReviewPage({
  presenting = false,
}: {
  presenting?: boolean;
}) {
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../server/db");
  let data: WeeklyReviewData | undefined;
  try {
    data = await readWeeklyReview(
      db,
      actor,
      requestClock(await headers()),
      presenting,
    );
  } catch (error) {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
  }
  return (
    <WeeklyReviewView
      actorId={actor.id}
      actorRole={actor.role}
      initialData={data}
      presenting={presenting}
    />
  );
}
