import {
  pushEndpointInputSchema,
  pushFingerprintSchema,
  pushSubscriptionConfigSchema,
  pushSubscriptionSchema,
} from "../../../../lib/push-subscription";
import { notificationActor } from "../../../../server/http/notification-route";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../server/http/task-route";
import { readWebPushConfig } from "../../../../server/notify/web-push";
import { requestClock } from "../../../../server/request-clock";
import {
  getPushSubscriptionConfig,
  removePushSubscription,
  savePushSubscription,
} from "../../../../server/services/push-subscriptions";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await notificationActor(request);
    const entries = [...new URL(request.url).searchParams];
    if (
      entries.length > 1 ||
      (entries.length && entries[0][0] !== "fingerprint")
    )
      throw new TaskError("INVALID_INPUT");
    const fingerprint = entries.length
      ? pushFingerprintSchema.safeParse(entries[0][1])
      : undefined;
    if (fingerprint && !fingerprint.success)
      throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    const result = await getPushSubscriptionConfig(
      db,
      actor,
      readWebPushConfig()?.publicKey ?? null,
      fingerprint?.data,
    );
    return taskJson(pushSubscriptionConfigSchema.parse(result));
  });
}

export function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await notificationActor(request);
    const parsed = pushSubscriptionSchema.safeParse(
      await readTaskJson(request),
    );
    if (!parsed.success || new URL(request.url).search)
      throw new TaskError("INVALID_INPUT");
    if (!readWebPushConfig()) throw new TaskError("UNAVAILABLE");
    const { db } = await import("../../../../server/db");
    await savePushSubscription(
      db,
      actor,
      parsed.data,
      requestClock(request.headers),
    );
    return taskJson({ ok: true });
  });
}

export function DELETE(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await notificationActor(request);
    const parsed = pushEndpointInputSchema.safeParse(
      await readTaskJson(request),
    );
    if (!parsed.success || new URL(request.url).search)
      throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    await removePushSubscription(db, actor, parsed.data.endpoint);
    return taskJson({ ok: true });
  });
}
