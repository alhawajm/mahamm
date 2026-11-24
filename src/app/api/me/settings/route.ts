import {
  personalSettingsActorHeader,
  personalSettingsPatchSchema,
} from "../../../../lib/personal-settings";
import { getActor } from "../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import {
  getOwnPersonalSettings,
  updateOwnPersonalSettings,
} from "../../../../server/services/personal-settings";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

async function settingsActor(request: Request) {
  const actor = await getActor();
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
  // Match the page's account to the authenticated session even after a tab switch.
  if (request.headers.get(personalSettingsActorHeader) !== actor.id)
    throw new TaskError("FORBIDDEN");
  return actor;
}

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await settingsActor(request);
    const { db } = await import("../../../../server/db");
    return taskJson(await getOwnPersonalSettings(db, actor));
  });
}

export async function PATCH(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await settingsActor(request);
    const patch = personalSettingsPatchSchema.safeParse(
      await readTaskJson(request),
    );
    if (!patch.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    const settings = await updateOwnPersonalSettings(
      db,
      actor,
      patch.data,
      requestClock(request.headers),
    );
    return taskJson(settings);
  });
}
