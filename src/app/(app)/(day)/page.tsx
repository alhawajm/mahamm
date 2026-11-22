import { forbidden, redirect } from "next/navigation";
import { MyDayScreen } from "../../../features/my-day/my-day-screen";
import { systemClock } from "../../../lib/clock";
import type { MyDay } from "../../../lib/my-day";
import { requireCompletedEntry } from "../../../server/entry-context";
import { getMyDay } from "../../../server/services/my-day";
import { TaskError } from "../../../server/services/task-transaction";

export default async function MyDayPage() {
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../../server/db");
  let data: MyDay | undefined;
  try {
    data = await getMyDay(db, actor, systemClock);
  } catch (error) {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
  }
  return <MyDayScreen actorId={actor.id} initialData={data} />;
}
