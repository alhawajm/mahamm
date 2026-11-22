"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button, Field, Input } from "../../components/ui/controls";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet, useToast } from "../../components/ui/overlays";
import type { TaskDetailDto } from "../../lib/task-detail";
import { MyDayApiError } from "../my-day/data";
import { useDuplicateTask } from "./data";
import { DetailMarkdown } from "./detail-markdown";
import styles from "./task-detail-surface.module.css";

export function DuplicateTaskDraft({
  detail,
  online,
  onClose,
}: {
  detail: TaskDetailDto;
  online: boolean;
  onClose(): void;
}) {
  const t = useTranslations("TaskDetail");
  const ui = useTranslations("Ui");
  const errors = useTranslations("MyDay");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const id = useId();
  const toast = useToast();
  const [source] = useState(() => ({
    description: detail.task.description,
    isPrivate: detail.task.isPrivate,
    checklist: detail.checklist.map((item) => item.text),
  }));
  const [title, setTitle] = useState(detail.task.title);
  const [dueDate, setDueDate] = useState<string>();
  const [failed, setFailed] = useState(false);
  const sending = useRef(false);
  const mutation = useDuplicateTask(detail.actor.id, detail.task.id);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !online || !dueDate || !title.trim()) return;
    sending.current = true;
    setFailed(false);
    try {
      await mutation.mutateAsync({
        title: title.trim(),
        description: source.description,
        dueDate,
        checklist: source.checklist,
        isPrivate: source.isPrivate,
        priority: "NORMAL",
        assignDirectly: false,
      });
      onClose();
      toast({ message: t("duplicateDraft.saved") });
    } catch (error) {
      const lostAccess =
        error instanceof MyDayApiError && [401, 404].includes(error.status);
      if (lostAccess) onClose();
      else setFailed(true);
      toast({
        message: errors(lostAccess ? "noAccess" : "couldNotSave"),
        tone: "error",
      });
    } finally {
      sending.current = false;
    }
  }

  return (
    <Sheet
      trigger={null}
      open
      title={t("duplicateDraft.title")}
      description={t("duplicateDraft.prompt")}
      closeLabel={ui("close")}
      onOpenChange={(open) => {
        if (!open && !sending.current) onClose();
      }}
    >
      <form className={styles.draft} onSubmit={submit}>
        <Field id={id} label={t("title")}>
          <Input
            id={id}
            dir="auto"
            value={title}
            disabled={mutation.isPending}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <DatePicker
          value={dueDate}
          onValueChange={setDueDate}
          label={t("dueDate")}
          today={detail.today}
          holidays={detail.holidays}
          locale={locale}
          disabled={mutation.isPending}
          labels={{
            today: ui("date.today"),
            tomorrow: ui("date.tomorrow"),
            thursday: ui("date.thursday"),
            nextWeek: ui("date.nextWeek"),
            pick: ui("date.pick"),
            nonWorking: ui("date.nonWorking"),
            holiday: ui("date.holiday"),
            previousMonth: ui("date.previousMonth"),
            nextMonth: ui("date.nextMonth"),
          }}
        />
        {(source.description || source.checklist.length > 0) && (
          <details className={styles.copied}>
            <summary>{t("duplicateDraft.details")}</summary>
            {source.description && <DetailMarkdown text={source.description} />}
            {source.checklist.length > 0 && (
              <ul>
                {source.checklist.map((item, index) => (
                  <li key={`${index}:${item}`} dir="auto">
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </details>
        )}
        {!online && <p role="status">{errors("offline")}</p>}
        {failed && <p role="alert">{errors("couldNotSave")}</p>}
        <Button
          type="submit"
          variant="primary"
          loading={mutation.isPending}
          disabled={!online || !dueDate || !title.trim()}
        >
          {t("duplicateDraft.create")}
        </Button>
      </form>
    </Sheet>
  );
}
