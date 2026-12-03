import { eventRequestBatchHeader } from "../../lib/notification-summary";
import { notificationActorHeader } from "../../lib/notifications";
import { reminderDetailsHeader } from "../../lib/reminders";
import { weeklySummaryHeader } from "../../lib/weekly-summary";
import { getActor } from "../auth/auth";
import { TaskError } from "../services/task-transaction";

export async function notificationActor(request: Request) {
  const actor = await getActor();
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  // A tab can outlive the account that issued its view. Auth still comes from the session.
  const expected = request.headers.get(notificationActorHeader);
  if (expected !== null && expected !== actor.id)
    throw new TaskError("FORBIDDEN");
  return actor;
}

export function notificationVisibility(request: Request) {
  const version = request.headers.get(reminderDetailsHeader);
  return {
    reminderVersion: version === "2" ? 2 : version === "1" ? 1 : 0,
    includeWeeklySummary: request.headers.get(weeklySummaryHeader) === "1",
    includeEventRequestBatches:
      request.headers.get(eventRequestBatchHeader) === "1",
  } as const;
}
