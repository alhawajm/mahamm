import { z } from "zod";
import { notificationActorHeader } from "../../lib/notification-summary";

export const subscriptionUrl = "/api/push/subscription";
const acknowledgement = z.object({ ok: z.literal(true) }).strict();

export class PushRequestError extends Error {
  constructor(readonly status: number) {
    super("Device notification request failed.");
  }
}

export async function requestDevice(
  actorId: string,
  method: "POST" | "DELETE",
  path: string,
  input: unknown,
  keepalive = false,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(path, {
      method,
      keepalive,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        [notificationActorHeader]: actorId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
    if (method === "DELETE" && response.status === 404) return;
    if (!response.ok) throw new PushRequestError(response.status);
    acknowledgement.parse(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

export function forgetPushDevice(
  actorId: string,
  subscription: PushSubscription,
  keepalive = false,
) {
  return requestDevice(
    actorId,
    "DELETE",
    subscriptionUrl,
    { endpoint: subscription.endpoint },
    keepalive,
  );
}
