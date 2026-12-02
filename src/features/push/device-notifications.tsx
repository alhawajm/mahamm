"use client";

import { useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "../../components/ui/controls";
import {
  clearDeviceNotifications,
  forgetPushDevice,
  inspectPushDevice,
  linkPushDevice,
  PushRequestError,
  testPushDevice,
  unlinkBrowserPush,
  type PushDevice,
} from "./browser";
import styles from "./device-notifications.module.css";

const subscribeOnline = (notify: () => void) => {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
};
const browserOnline = () => navigator.onLine;
const serverOnline = () => true;

type Action = "enable" | "disable" | "reset" | "test";
type Device = PushDevice | { kind: "checking" | "error" };
type Feedback =
  | { tone: "status"; key: "testAccepted" | "browserStillLinked" }
  | {
      tone: "error";
      key:
        | "enableFailed"
        | "disableFailed"
        | "testFailed"
        | "testThrottled"
        | "expired";
    };

export function DeviceNotifications({
  actorId,
  placement,
  disabledCopy,
}: {
  actorId: string;
  placement: "welcome" | "settings" | "system";
  disabledCopy?: string;
}) {
  const t = useTranslations("Push");
  const heading = useId();
  const online = useSyncExternalStore(
    subscribeOnline,
    browserOnline,
    serverOnline,
  );
  const [device, setDevice] = useState<Device>({ kind: "checking" });
  const [feedback, setFeedback] = useState<Feedback>();
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<Action>();
  const inFlight = useRef(false);
  const inspection = useRef<AbortController | undefined>(undefined);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const mainAction = useRef<HTMLButtonElement>(null);
  const testAction = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!online) return;
    function check() {
      if (inFlight.current) return;
      inspection.current?.abort();
      const request = new AbortController();
      inspection.current = request;
      void inspectPushDevice(actorId, request.signal).then(
        (current) => {
          if (!request.signal.aborted) setDevice(current);
        },
        () => {
          if (!request.signal.aborted) setDevice({ kind: "error" });
        },
      );
    }
    check();
    window.addEventListener("focus", check);
    return () => {
      window.removeEventListener("focus", check);
      inspection.current?.abort();
    };
  }, [actorId, online, revision]);

  function recheck() {
    setDevice({ kind: "checking" });
    setFeedback(undefined);
    setRevision((value) => value + 1);
  }

  async function perform(action: Action) {
    if (device.kind !== "ready" || inFlight.current || !navigator.onLine)
      return;
    inFlight.current = true;
    inspection.current?.abort();
    setPending(action);
    setFeedback(undefined);
    const initiatingAction = action === "test" ? testAction : mainAction;
    const resumeFocus = document.activeElement === initiatingAction.current;
    let subscription = device.subscription;
    try {
      if (action === "enable" && device.serverKey && !device.resetRequired) {
        // The native permission prompt belongs to this direct tap. The worker and key are already ready.
        subscription ??= await device.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: device.serverKey,
        });
        setDevice({ ...device, subscription });
        await linkPushDevice(actorId, subscription);
        setDevice({ ...device, subscription, registered: true });
      } else if (action === "test" && subscription) {
        await testPushDevice(actorId, subscription);
        setFeedback({ tone: "status", key: "testAccepted" });
      } else if (subscription && (action === "reset" || action === "disable")) {
        if (device.registered) await forgetPushDevice(actorId, subscription);
        const [removed] = await Promise.all([
          unlinkBrowserPush(device.registration, subscription),
          clearDeviceNotifications(device.registration),
        ]);
        setDevice({
          ...device,
          subscription: removed ? null : subscription,
          registered: false,
          resetRequired: !removed,
        });
        if (!removed)
          setFeedback({ tone: "status", key: "browserStillLinked" });
      }
    } catch (error) {
      const status =
        error instanceof PushRequestError ? error.status : undefined;
      if (action === "enable") {
        if (Notification.permission === "denied")
          setDevice({ kind: "blocked" });
        else if (status === 409 && subscription)
          setDevice({
            ...device,
            subscription,
            registered: false,
            resetRequired: true,
          });
        else setFeedback({ tone: "error", key: "enableFailed" });
      } else if (action === "test") {
        if ((status === 404 || status === 410) && subscription) {
          const removed = await unlinkBrowserPush(
            device.registration,
            subscription,
          );
          setDevice({
            ...device,
            subscription: removed ? null : subscription,
            registered: false,
            resetRequired: !removed,
          });
          setFeedback({ tone: "error", key: "expired" });
        } else {
          setFeedback({
            tone: "error",
            key: status === 429 ? "testThrottled" : "testFailed",
          });
        }
      } else setFeedback({ tone: "error", key: "disableFailed" });
    } finally {
      inFlight.current = false;
      setPending(undefined);
      if (resumeFocus)
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) {
            const target =
              initiatingAction.current ??
              mainAction.current ??
              panelHeading.current;
            target?.focus({ preventScroll: true });
          }
        });
    }
  }

  const ready = device.kind === "ready" ? device : undefined;
  const enabled = Boolean(
    ready?.registered && ready.serverKey && !ready.resetRequired,
  );
  const status = !online
    ? "offline"
    : ready
      ? ready.resetRequired
        ? "differentSetup"
        : !ready.serverKey
          ? "unavailable"
          : enabled
            ? "enabled"
            : "disabled"
      : device.kind === "error"
        ? "checkFailed"
        : device.kind;
  const action =
    ready &&
    (ready.resetRequired
      ? "reset"
      : ready.registered
        ? "disable"
        : ready.serverKey
          ? "enable"
          : undefined);
  const checkFailed = device.kind === "error";
  const canTest = enabled && placement !== "welcome";
  const manageAction = placement !== "system" ? action : undefined;
  const showActions = online && (manageAction || checkFailed || canTest);

  return (
    <section
      aria-labelledby={heading}
      aria-busy={Boolean(pending)}
      className={styles.panel}
      data-placement={placement}
      data-push-device=""
    >
      <h3 id={heading} ref={panelHeading} tabIndex={-1}>
        {t("title")}
      </h3>
      <p className={styles.copy} role="status">
        {status === "disabled" ? (disabledCopy ?? t(status)) : t(status)}
      </p>
      {showActions && (
        <div className={styles.actions}>
          {checkFailed && (
            <Button variant="secondary" onClick={recheck}>
              {t("retry")}
            </Button>
          )}
          {canTest && (
            <Button
              key="test"
              ref={testAction}
              variant="secondary"
              disabled={Boolean(pending)}
              loading={pending === "test"}
              onClick={() => void perform("test")}
            >
              {t("test")}
            </Button>
          )}
          {manageAction && (
            <Button
              key="device"
              ref={mainAction}
              variant={manageAction === "disable" ? "ghost" : "secondary"}
              disabled={Boolean(pending)}
              loading={pending === manageAction}
              onClick={() => void perform(manageAction)}
            >
              {t(manageAction)}
            </Button>
          )}
        </div>
      )}
      {feedback && (
        <p
          className={styles.copy}
          data-tone={feedback.tone}
          role={feedback.tone === "error" ? "alert" : "status"}
        >
          {t(feedback.key)}
        </p>
      )}
    </section>
  );
}
