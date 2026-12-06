"use client";

import { CalendarDays } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Button } from "../../components/ui/basic-controls";
import type { MyDay } from "../../lib/my-day";
import { useCaptureControls, useCaptureHasDraft } from "../capture/provider";
import { LoadingSheet } from "../my-day/loading-sheet";
import styles from "./day-plan-entry.module.css";

const DayPlanDialog = lazy(() =>
  import("./day-plan-sheet").then(({ DayPlanDialog }) => ({
    default: DayPlanDialog,
  })),
);

function usePrompt(hideAt: string | undefined, serverNow: string) {
  const [expired, setExpired] = useState<string>();
  useEffect(() => {
    if (!hideAt) return;
    const remaining = Math.max(0, Date.parse(hideAt) - Date.parse(serverNow));
    const timer = window.setTimeout(() => setExpired(hideAt), remaining);
    return () => window.clearTimeout(timer);
  }, [hideAt, serverNow]);
  return Boolean(hideAt && expired !== hideAt);
}

export function DayPlanEntry({
  day,
  heading,
  empty,
}: {
  day: MyDay;
  heading: RefObject<HTMLHeadingElement | null>;
  empty: boolean;
}) {
  const t = useTranslations("DayPlan");
  const { online } = useCaptureControls();
  const hasDraft = useCaptureHasDraft();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const visible = usePrompt(day.planPrompt?.hideAt, day.now);
  function close(saved = false) {
    setOpen(false);
    requestAnimationFrame(() => {
      const target =
        !saved && opener.current?.isConnected
          ? opener.current
          : heading.current;
      target?.focus({ preventScroll: true });
    });
  }

  return (
    <>
      {visible && (
        <div className={styles.prompt} data-day-plan-prompt="">
          <Button
            ref={opener}
            variant={empty || hasDraft ? "secondary" : "primary"}
            onClick={() => setOpen(true)}
            disabled={!online}
          >
            <CalendarDays aria-hidden="true" size={18} />
            {t("card.title")}
          </Button>
          <p>{t("card.description")}</p>
        </div>
      )}
      {open && (
        <Suspense
          fallback={
            <LoadingSheet
              title={t("title")}
              label={t("loading")}
              onClose={() => close()}
            />
          }
        >
          <DayPlanDialog actorId={day.actor.id} onClose={close} />
        </Suspense>
      )}
    </>
  );
}
