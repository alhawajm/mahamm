import { forbidden, redirect } from "next/navigation";
import { headers } from "next/headers";
import { Suspense } from "react";
import { MyDayScreen } from "../../../features/my-day/my-day-screen";
import type { MyDay } from "../../../lib/my-day";
import { can } from "../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../server/entry-context";
import { requestClock } from "../../../server/request-clock";
import { getMyDay } from "../../../server/services/my-day";
import { TaskError } from "../../../server/services/task-transaction";

export default async function HomePage() {
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../../server/db");
  let data: MyDay | undefined;
  try {
    data = await getMyDay(db, actor, requestClock(await headers()));
  } catch (error) {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
  }
  return (
    <Suspense>
      <MyDayScreen
        actorId={actor.id}
        canReadOverview={can(actor, "overview.read")}
        initialData={data}
      />
    </Suspense>
  );
}
