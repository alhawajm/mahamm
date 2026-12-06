import { notificationActorHeader } from "../../lib/notification-summary";
import {
  pushEndpointFingerprint,
  pushSubscriptionConfigSchema,
} from "../../lib/push-subscription";
import { within } from "./device-disconnect";
import {
  PushRequestError,
  requestDevice,
  subscriptionUrl,
} from "./device-request";

export {
  clearDeviceNotifications,
  disconnectDevicePush,
} from "./device-disconnect";
export { forgetPushDevice, PushRequestError } from "./device-request";

export type PushDevice =
  | { kind: "homeScreen" | "unsupported" | "blocked" | "unavailable" }
  | {
      kind: "ready";
      registration: ServiceWorkerRegistration;
      serverKey: ArrayBuffer | null;
      subscription: PushSubscription | null;
      registered: boolean;
      resetRequired: boolean;
    };

function needsHomeScreen() {
  const ios =
    /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = (navigator as Navigator & { standalone?: boolean })
    .standalone;
  return (
    ios &&
    !standalone &&
    !window.matchMedia("(display-mode: standalone)").matches
  );
}

function supported() {
  return (
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function browserKey(value: string) {
  const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
  if (bytes.length !== 65 || bytes[0] !== 4)
    throw new Error("Invalid device notification key.");
  return buffer;
}

function keyMatches(subscription: PushSubscription, key: ArrayBuffer) {
  const used = subscription.options.applicationServerKey;
  if (!used || used.byteLength !== key.byteLength) return false;
  const expected = new Uint8Array(key);
  return new Uint8Array(used).every(
    (value, index) => value === expected[index],
  );
}

async function activeWorker(
  registration: ServiceWorkerRegistration | undefined,
) {
  if (
    registration?.active &&
    new URL(registration.active.scriptURL).pathname === "/sw.js"
  )
    return registration;
  const installed = await within(
    navigator.serviceWorker.register("/sw.js", { scope: "/" }),
    8_000,
  );
  return installed.active
    ? installed
    : within(navigator.serviceWorker.ready, 8_000);
}

export async function inspectPushDevice(
  actorId: string,
  signal: AbortSignal,
): Promise<PushDevice> {
  if (needsHomeScreen()) return { kind: "homeScreen" };
  if (!supported()) return { kind: "unsupported" };
  if (Notification.permission === "denied") return { kind: "blocked" };
  const existing = await within(
    navigator.serviceWorker.getRegistration("/"),
    8_000,
  );
  const subscription = existing
    ? await within(existing.pushManager.getSubscription(), 8_000)
    : null;
  const suffix = subscription
    ? `?fingerprint=${await pushEndpointFingerprint(subscription.endpoint)}`
    : "";
  const response = await within(
    fetch(subscriptionUrl + suffix, {
      signal,
      cache: "no-store",
      headers: { [notificationActorHeader]: actorId },
    }),
    8_000,
  );
  if (!response.ok) throw new PushRequestError(response.status);
  const status = pushSubscriptionConfigSchema.parse(await response.json());
  if (subscription && status.registered === undefined)
    throw new Error("Missing device notification state.");
  const key = status.publicKey !== null ? browserKey(status.publicKey) : null;
  if (!key && (!existing || !subscription || !status.registered))
    return { kind: "unavailable" };
  const registration = key ? await activeWorker(existing) : existing;
  if (!registration) return { kind: "unavailable" };
  const registered = Boolean(subscription && status.registered);
  return {
    kind: "ready",
    registration,
    subscription,
    serverKey: key,
    registered,
    resetRequired: Boolean(
      subscription && key && (!registered || !keyMatches(subscription, key)),
    ),
  };
}

export function linkPushDevice(
  actorId: string,
  subscription: PushSubscription,
) {
  const { endpoint, expirationTime, keys } = subscription.toJSON();
  return requestDevice(actorId, "POST", subscriptionUrl, {
    endpoint,
    keys,
    expirationTime,
  });
}

export function testPushDevice(
  actorId: string,
  subscription: PushSubscription,
) {
  return requestDevice(actorId, "POST", `${subscriptionUrl}/test`, {
    endpoint: subscription.endpoint,
  });
}

export async function unlinkBrowserPush(
  registration: ServiceWorkerRegistration,
  subscription: PushSubscription,
) {
  try {
    if (await within(subscription.unsubscribe(), 8_000)) return true;
    return (
      (await within(registration.pushManager.getSubscription(), 8_000)) === null
    );
  } catch {
    return false;
  }
}
