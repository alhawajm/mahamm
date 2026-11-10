"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { BrandWordmark } from "../../components/brand-wordmark";
import { Button, Field, Input } from "../../components/ui/controls";
import {
  Card,
  SectionHeader,
  SegmentedProgress,
  TaskRow,
  type Status,
} from "../../components/ui/content";
import { Sheet, useToast } from "../../components/ui/overlays";
import styles from "./dev.module.css";

/** A visual composition of the kit, not a task query or capture implementation. */
export function DailyExample() {
  const t = useTranslations("Ui");
  const brand = useTranslations("App");
  const [status, setStatus] = useState<Status>("IN_PROGRESS");
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const labels = {
    TODO: t("status.TODO"),
    IN_PROGRESS: t("status.IN_PROGRESS"),
    IN_REVIEW: t("status.IN_REVIEW"),
    DONE: t("status.DONE"),
    DROPPED: t("status.DROPPED"),
  };
  const meta = (
    <>
      <span>{t("content.project")}</span>
      <span>{t("content.due")}</span>
    </>
  );
  return (
    <main className={styles.daily}>
      <header className={styles.dailyHeader}>
        <BrandWordmark alt={brand("brand")} priority />
        <div>
          <p className={styles.note}>{t("preview.date")}</p>
          <h1>{t("preview.title")}</h1>
        </div>
      </header>
      <div className={styles.greeting}>
        <h2>{t("preview.greeting")}</h2>
        <p>{t("preview.planText")}</p>
      </div>
      <Card>
        <h3>{t("preview.plan")}</h3>
        <SegmentedProgress
          total={20}
          done={12}
          progress={4}
          review={2}
          label={t("content.progress")}
          labels={{
            done: labels.DONE,
            progress: labels.IN_PROGRESS,
            review: labels.IN_REVIEW,
            todo: labels.TODO,
          }}
        />
      </Card>
      <Card>
        <SectionHeader title={t("preview.focus")} count={2} />
        <TaskRow
          title={t("content.sampleTitle")}
          status={status}
          labels={labels}
          menuLabel={t("status.menu")}
          meta={meta}
          onStatusChange={setStatus}
          onComplete={() => {
            setStatus("DONE");
            toast({
              message: t("saved"),
              action: {
                label: t("undo"),
                onClick: () => setStatus("IN_PROGRESS"),
              },
            });
          }}
          completeLabel={t("overlays.showToast")}
        />
        <TaskRow
          title={t("content.secondTitle")}
          status="TODO"
          labels={labels}
          menuLabel={t("status.menu")}
          meta={meta}
        />
      </Card>
      <Sheet
        trigger={<Button variant="primary">{t("content.emptyAction")}</Button>}
        title={t("overlays.captureTitle")}
        description={t("overlays.captureDescription")}
        closeLabel={t("close")}
        open={open}
        onOpenChange={setOpen}
      >
        <div className={styles.stack}>
          <Field id="daily-capture" label={t("field.title")}>
            <Input id="daily-capture" placeholder={t("field.placeholder")} />
          </Field>
          <Button
            onClick={() => {
              setOpen(false);
              toast({ message: t("overlays.example") });
            }}
          >
            {t("overlays.captureAction")}
          </Button>
        </div>
      </Sheet>
      <p className={styles.notice}>{t("preview.notice")}</p>
    </main>
  );
}
