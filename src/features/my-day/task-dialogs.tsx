"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { StatusPill } from "../../components/ui/content";
import { Button, Field, Select, Textarea } from "../../components/ui/controls";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet, SidePanel } from "../../components/ui/overlays";
import type { MyDay, MyDayTask } from "../../lib/my-day";
import type { MyDayAction } from "./data";
import styles from "./my-day-screen.module.css";
import { formatDate, personName, type TaskCommand } from "./task-row";

export type FormCommand = Extract<
  TaskCommand,
  "SEND_FOR_REVIEW" | "RETURN" | "DROP" | "BLOCK" | "SCHEDULE" | "HAND_OVER"
>;
export type ActionProblem = "couldNotSave" | "changed" | "noAccess" | "offline";

export function requiresForm(action: TaskCommand): action is FormCommand {
  return (
    action === "SEND_FOR_REVIEW" ||
    action === "RETURN" ||
    action === "DROP" ||
    action === "BLOCK" ||
    action === "SCHEDULE" ||
    action === "HAND_OVER"
  );
}

export function TaskSummary({
  task,
  onClose,
}: {
  task: MyDayTask;
  onClose(): void;
}) {
  const t = useTranslations("MyDay");
  const ui = useTranslations("Ui");
  const locale = useLocale();
  const priorityLabel =
    task.priority === "NORMAL" ? undefined : t(`priority.${task.priority}`);
  return (
    <SidePanel
      trigger={null}
      title={<bdi dir="auto">{task.title}</bdi>}
      description={t("summary")}
      closeLabel={ui("close")}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className={styles.summary}>
        <div className={styles.summaryStatus}>
          <StatusPill
            status={task.status}
            label={ui(`status.${task.status}`)}
          />
          {task.isPrivate && <span>{t("private")}</span>}
          {priorityLabel && <span>{priorityLabel}</span>}
        </div>
        <dl className={styles.properties}>
          <div>
            <dt>{t("owner")}</dt>
            <dd>
              <bdi dir="auto">{personName(task.owner, locale)}</bdi>
            </dd>
          </div>
          {task.project && (
            <div>
              <dt>{t("project")}</dt>
              <dd>
                <bdi dir="auto">{task.project.name}</bdi>
              </dd>
            </div>
          )}
          {task.dueDate && (
            <div>
              <dt>{t("dueDate")}</dt>
              <dd>
                <time dateTime={task.dueDate}>
                  {formatDate(task.dueDate, locale, { dateStyle: "full" })}
                </time>
                {task.dueTime && (
                  <>
                    {" "}
                    · <bdi>{task.dueTime}</bdi>
                  </>
                )}
              </dd>
            </div>
          )}
        </dl>
        {task.isBlocked && (
          <div className={styles.blockedNote}>
            <strong>{t("blocked")}</strong>
            {task.blockedReason && <p dir="auto">{task.blockedReason}</p>}
          </div>
        )}
        {task.checklist.total > 0 && <p>{t("checklist", task.checklist)}</p>}
        {task.description && (
          <p className={styles.description} dir="auto">
            {task.description}
          </p>
        )}
      </div>
    </SidePanel>
  );
}

export function TaskActionSheet({
  task,
  day,
  command,
  online,
  busy,
  onSubmit,
  onClose,
}: {
  task: MyDayTask;
  day: MyDay;
  command: FormCommand | "WIP";
  online: boolean;
  busy: boolean;
  onSubmit(input: MyDayAction): Promise<ActionProblem | undefined>;
  onClose(): void;
}) {
  const t = useTranslations("MyDay");
  const ui = useTranslations("Ui");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const [date, setDate] = useState(task.dueDate ?? day.today);
  const [message, setMessage] = useState("");
  const [person, setPerson] = useState(
    command === "SEND_FOR_REVIEW" &&
      task.requesterId !== task.ownerId &&
      !task.isPrivate &&
      day.people.some(({ id }) => id === task.requesterId)
      ? task.requesterId
      : "",
  );
  const [problem, setProblem] = useState<ActionProblem>();
  const submitting = useRef(false);
  const textFocus = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();
  const wip = command === "WIP";
  const schedule = command === "SCHEDULE";
  const personField = command === "SEND_FOR_REVIEW" || command === "HAND_OVER";
  const textField = !schedule && !personField && !wip;
  const eligiblePeople = day.people.filter(({ id }) =>
    command === "HAND_OVER"
      ? id !== task.ownerId
      : !task.isPrivate || id === task.ownerId,
  );
  const actionLabel = wip ? t("dialogs.startAnyway") : t(`action.${command}`);

  function draft(): MyDayAction {
    switch (command) {
      case "WIP":
        return { action: "START", startAnyway: true };
      case "SCHEDULE":
        return { action: command, dueDate: date };
      case "HAND_OVER":
        return { action: command, ownerId: person };
      case "SEND_FOR_REVIEW":
        return { action: command, reviewerId: person };
      case "RETURN":
        return { action: command, comment: message };
      case "DROP":
      case "BLOCK":
        return { action: command, reason: message.trim() };
    }
  }

  const unavailable =
    busy ||
    !online ||
    (personField && !person) ||
    (textField && !message.trim());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unavailable || submitting.current) return;
    submitting.current = true;
    setProblem(undefined);
    try {
      setProblem(await onSubmit(draft()));
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Sheet
      trigger={null}
      title={wip ? t("dialogs.wipTitle") : actionLabel}
      description={t.rich(
        wip ? "dialogs.wipDescription" : "dialogs.description",
        {
          task: () => <bdi dir="auto">{task.title}</bdi>,
        },
      )}
      closeLabel={ui("close")}
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) onClose();
      }}
      initialFocusRef={textField ? textFocus : undefined}
    >
      <form className={styles.form} onSubmit={submit}>
        {schedule && (
          <DatePicker
            value={date}
            onValueChange={setDate}
            label={t("dueDate")}
            today={day.today}
            holidays={day.holidays}
            locale={locale}
            disabled={busy || !online}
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
        )}
        {personField && (
          <Field
            id={fieldId}
            label={t(
              command === "HAND_OVER" ? "dialogs.newOwner" : "dialogs.reviewer",
            )}
          >
            <Select
              id={fieldId}
              value={person}
              onValueChange={setPerson}
              placeholder={t("dialogs.choosePerson")}
              disabled={busy || !online}
              options={eligiblePeople.map((person) => ({
                value: person.id,
                label: personName(person, locale),
              }))}
            />
          </Field>
        )}
        {textField && (
          <Field
            id={fieldId}
            label={t(
              command === "RETURN" ? "dialogs.changes" : "dialogs.reason",
            )}
          >
            <Textarea
              id={fieldId}
              ref={textFocus}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              disabled={busy}
              required
              rows={3}
            />
          </Field>
        )}
        {problem && (
          <p className={styles.problem} role="alert">
            {t(problem)}
          </p>
        )}
        {!online && (
          <p className={styles.notice} role="status">
            {t("offline")}
          </p>
        )}
        <div className={styles.formActions}>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button
            type="submit"
            variant={command === "DROP" ? "danger" : "primary"}
            disabled={unavailable}
          >
            {schedule ? t("dialogs.saveDate") : actionLabel}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
