"use client";

import { CalendarDays } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "../../components/ui/controls";
import { useToast } from "../../components/ui/overlays";
import type { MyDay } from "../../lib/my-day";
import { InlinePlanCapture } from "../capture/composer";
import { useCapture } from "../capture/provider";
import { useDayPlan, useDayPlanWrite, type DayPlanDraft } from "./data";
import { DayPlanSheet } from "./day-plan-sheet";
import styles from "./day-plan-entry.module.css";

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
  const toast = useToast();
  const { online, saving: capturing, draft: captureDraft } = useCapture();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const visible = usePrompt(day.planPrompt?.hideAt, day.now);
  const query = useDayPlan(day.actor.id, open);
  const { save, pending } = useDayPlanWrite(day.actor.id);

  function close(saved = false) {
    if (pending && !saved) return;
    setOpen(false);
    requestAnimationFrame(() => {
      const target =
        !saved && opener.current?.isConnected
          ? opener.current
          : heading.current;
      target?.focus({ preventScroll: true });
    });
  }

  async function submit(draft: DayPlanDraft) {
    const problem = await save(draft);
    if (problem) {
      toast({ message: t(problem), tone: "error" });
      return problem;
    }
    close(true);
    toast({ message: t("saved") });
  }

  return (
    <>
      {visible && (
        <div className={styles.prompt} data-day-plan-prompt="">
          <Button
            ref={opener}
            variant={
              empty || captureDraft.input.trim() ? "secondary" : "primary"
            }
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
        <DayPlanSheet
          context={query.data}
          online={online}
          pending={pending || capturing}
          error={query.isError}
          onRetry={() => {
            void query.refetch();
          }}
          onClose={() => close()}
          onSubmit={submit}
          capture={<InlinePlanCapture />}
        />
      )}
    </>
  );
}
