"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent, type RefObject } from "react";
import { Button, Field, Input } from "../../components/ui/basic-controls";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet } from "../../components/ui/overlays";
import {
  taskSplitInputSchema,
  type TaskSplitInput,
} from "../../lib/task-split";
import styles from "./my-day-screen.module.css";
import type { ActionProblem } from "./task-dialogs";

export function TaskSplitFields({
  title,
  dueDate,
  today,
  holidays,
  disabled,
  titleRef,
  onTitleChange,
  onDueDateChange,
}: {
  title: string;
  dueDate?: string;
  today: string;
  holidays: readonly string[];
  disabled: boolean;
  titleRef?: RefObject<HTMLInputElement | null>;
  onTitleChange(title: string): void;
  onDueDateChange(date: string): void;
}) {
  const t = useTranslations("TaskSplit");
  const ui = useTranslations("Ui");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const titleId = useId();
  return (
    <>
      <p className="text-app-sm text-app-text-muted">{t("explanation")}</p>
      <Field id={titleId} label={t("title")}>
        <Input
          ref={titleRef}
          id={titleId}
          value={title}
          disabled={disabled}
          onChange={(event) => onTitleChange(event.target.value)}
        />
      </Field>
      <DatePicker
        value={dueDate}
        onValueChange={onDueDateChange}
        label={t("dueDate")}
        today={today}
        holidays={holidays}
        locale={locale}
        disabled={disabled}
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
    </>
  );
}

export function TaskSplitSheet({
  taskTitle,
  today,
  holidays,
  online,
  busy,
  onSubmit,
  onClose,
  onCloseAutoFocus,
}: {
  taskTitle: string;
  today: string;
  holidays: readonly string[];
  online: boolean;
  busy: boolean;
  onSubmit(fields: TaskSplitInput): Promise<ActionProblem | undefined>;
  onClose(): void;
  onCloseAutoFocus?(event: Event): void;
}) {
  const t = useTranslations("TaskSplit");
  const ui = useTranslations("Ui");
  const errors = useTranslations("MyDay");
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState<string>();
  const [problem, setProblem] = useState<ActionProblem>();
  const titleRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const parsed = taskSplitInputSchema.safeParse({ title, dueDate });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || busy || !parsed.success || submitting.current) return;
    submitting.current = true;
    setProblem(undefined);
    try {
      setProblem(await onSubmit(parsed.data));
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Sheet
      trigger={null}
      open
      title={t("dialog")}
      description={<bdi dir="auto">{taskTitle}</bdi>}
      closeLabel={ui("close")}
      initialFocusRef={titleRef}
      onCloseAutoFocus={onCloseAutoFocus}
      onOpenChange={(open) => {
        if (!open && !submitting.current) onClose();
      }}
    >
      <form className={styles.form} onSubmit={submit}>
        <TaskSplitFields
          title={title}
          dueDate={dueDate}
          today={today}
          holidays={holidays}
          disabled={busy}
          titleRef={titleRef}
          onTitleChange={setTitle}
          onDueDateChange={setDueDate}
        />
        {!online && (
          <p role="status" className={styles.notice}>
            {errors("offline")}
          </p>
        )}
        {problem && online && (
          <p role="alert" className={styles.problem}>
            {errors(problem)}
          </p>
        )}
        <div className={styles.formActions}>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={!online || !parsed.success}
          >
            {t("save")}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
