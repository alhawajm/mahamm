import { forbidden, redirect } from "next/navigation";
import { InboxScreen } from "../../../features/inbox/inbox-screen";
import { systemClock } from "../../../lib/clock";
import type { InboxDto } from "../../../lib/inbox";
import { requireCompletedEntry } from "../../../server/entry-context";
import { getInbox } from "../../../server/services/inbox";
import { TaskError } from "../../../server/services/task-transaction";

export default async function InboxPage() {
  const { actor } = await requireCompletedEntry();
  const { db } = await import("../../../server/db");
  let data: InboxDto | undefined;
  try {
    data = await getInbox(db, actor, systemClock);
  } catch (error) {
    if (error instanceof TaskError && error.code === "UNAUTHENTICATED")
      redirect("/sign-in");
    if (error instanceof TaskError && error.code === "FORBIDDEN") forbidden();
  }
  return <InboxScreen actorId={actor.id} initialData={data} />;
}
