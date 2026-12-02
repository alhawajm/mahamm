import { forbidden, redirect } from "next/navigation";
import { headers } from "next/headers";
import { TaskCalendarScreen } from "../../../features/task-calendar/task-calendar-screen";
import type { TaskCalendar } from "../../../lib/task-calendar";
import { todayInBusinessTz } from "../../../lib/time";
import { requireCompletedEntry } from "../../../server/entry-context";
import { requestClock } from "../../../server/request-clock";
import { readTaskCalendar } from "../../../server/services/task-calendar";
import { TaskError } from "../../../server/services/task-transaction";

export default async function CalendarPage() {
  const { actor } = await requireCompletedEntry();
  const clock = requestClock(await headers());
  const today = todayInBusinessTz(clock.now());
  let initialData: TaskCalendar | undefined;
  try {
    const { db } = await import("../../../server/db");
    initialData = await readTaskCalendar(db, actor, undefined, clock);
  } catch (error) {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
  }
  return (
    <TaskCalendarScreen
      actorId={actor.id}
      today={today}
      initialData={initialData}
    />
  );
}
