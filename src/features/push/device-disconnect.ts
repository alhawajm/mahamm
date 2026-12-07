import { forgetPushDevice } from "./device-request";

export async function within<T>(
  promise: Promise<T>,
  milliseconds: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Device notification check timed out.")),
      milliseconds,
    );
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

export async function clearDeviceNotifications(
  registration: ServiceWorkerRegistration,
) {
  if (typeof registration.getNotifications !== "function") return;
  try {
    const notifications = await within(registration.getNotifications(), 1_000);
    for (const notice of notifications) notice.close();
  } catch {
    // Browsers may hold notification controls outside the app’s reach.
  }
}

/** Sign-out starts both removals while the current account is still available. */
export async function disconnectDevicePush(actorId: string): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  let expired = false;
  const disconnect = async () => {
    const registration = await navigator.serviceWorker.getRegistration("/");
    if (!registration || expired) return;
    const remove = async () => {
      const subscription = await registration.pushManager.getSubscription();
      if (!expired && subscription) {
        await Promise.allSettled([
          forgetPushDevice(actorId, subscription, true),
          subscription.unsubscribe(),
        ]);
      }
    };
    await Promise.allSettled([
      clearDeviceNotifications(registration),
      remove(),
    ]);
  };
  try {
    await within(disconnect(), 1_000);
  } catch {
    // Sign-out remains available if the browser or server cannot remove a device.
  } finally {
    expired = true;
  }
}
