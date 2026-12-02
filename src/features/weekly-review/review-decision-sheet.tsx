"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button, Field, Select, Textarea } from "../../components/ui/controls";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet } from "../../components/ui/overlays";
import { taskSplitInputSchema } from "../../lib/task-split";
import type { WeeklyReviewData } from "../../lib/weekly-review";
import type { WeeklyReviewMutation } from "../../lib/weekly-review-decision";
import { TaskSplitFields } from "../my-day/task-split-fields";
import { usePersonName } from "../projects/project-controls";
import styles from "./review-view.module.css";

type Candidate = WeeklyReviewData["decisions"][number];
type Blocked = WeeklyReviewData["blocked"][number];
type Person = WeeklyReviewData["people"][number];
type TaskChange = Exclude<WeeklyReviewMutation, { action: "FINISH" }>;

export type ReviewEditor =
  | { kind: "decision"; task: Candidate; weekStart: string }
  | { kind: "helper"; task: Blocked; weekStart: string };

export function decisionActions(task: Candidate, people: readonly Person[]) {
  return task.actions.filter(
    (action) =>
      action !== "HAND_OVER" ||
      people.some((person) => person.active && person.id !== task.owner.id),
  );
}

export function availableHelpers(task: Blocked, people: readonly Person[]) {
  return people.filter(
    (person) =>
      person.active &&
      person.id !== task.owner.id &&
      !task.helperIds.includes(person.id),
  );
}

export function ReviewDecisionSheet({
  editor,
  data,
  busy,
  online,
  onChange,
  onSave,
  onCloseAutoFocus,
}: {
  editor: ReviewEditor | null;
  data: WeeklyReviewData | null | undefined;
  busy: boolean;
  online: boolean;
  onChange(open: boolean): void;
  onSave(change: TaskChange): Promise<void>;
  onCloseAutoFocus(event: Event): void;
}) {
  const t = useTranslations("WeeklyReview");
  const ui = useTranslations("Ui");
  return (
    <Sheet
      trigger={null}
      open={Boolean(editor)}
      title={t(editor?.kind === "helper" ? "actions.ADD_HELPER" : "decide")}
      description={editor && <bdi>{editor.task.title}</bdi>}
      closeLabel={ui("close")}
      onOpenChange={onChange}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      {editor && data && (
        <DecisionForm
          editor={editor}
          data={data}
          busy={busy}
          online={online}
          onSave={onSave}
        />
      )}
    </Sheet>
  );
}

function DecisionForm({
  editor,
  data,
  busy,
  online,
  onSave,
}: {
  editor: ReviewEditor;
  data: WeeklyReviewData;
  busy: boolean;
  online: boolean;
  onSave(change: TaskChange): Promise<void>;
}) {
  const t = useTranslations("WeeklyReview");
  const splitMessages = useTranslations("TaskSplit");
  const ui = useTranslations("Ui");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const name = usePersonName();
  const id = useId();
  const area = useRef<HTMLDivElement>(null);
  const attempt = useRef<{ key: string; decisionId: string } | null>(null);
  const actions: TaskChange["action"][] =
    editor.kind === "helper"
      ? ["ADD_HELPER"]
      : decisionActions(editor.task, data.people);
  const [choice, choose] = useState<TaskChange["action"]>();
  const action = choice ?? (actions.length === 1 ? actions[0] : undefined);
  const [dueDate, setDueDate] = useState<string>();
  const [personId, setPersonId] = useState("");
  const [reason, setReason] = useState("");
  const [splitTitle, setSplitTitle] = useState("");
  const [splitDueDate, setSplitDueDate] = useState<string>();
  const people = (
    editor.kind === "helper"
      ? availableHelpers(editor.task, data.people)
      : data.people.filter(
          ({ active, id }) => active && id !== editor.task.owner.id,
        )
  ).sort((left, right) => name(left).localeCompare(name(right), locale));
  const personSelected = people.some(({ id }) => id === personId);
  useEffect(() => {
    area.current
      ?.querySelector<HTMLElement>("input, textarea, button")
      ?.focus();
  }, [action]);

  const split =
    action === "SPLIT"
      ? taskSplitInputSchema.safeParse({
          title: splitTitle,
          dueDate: splitDueDate,
        })
      : undefined;
  const values =
    action === "SPLIT" && split?.success
      ? { action, ...split.data }
      : action === "NEW_DATE" &&
          dueDate &&
          editor.kind === "decision" &&
          dueDate !== editor.task.dueDate
        ? { action, dueDate }
        : action === "DROP" && reason.trim()
          ? { action, reason: reason.trim() }
          : action === "HAND_OVER" && personSelected
            ? { action, ownerId: personId }
            : action === "ADD_HELPER" && personSelected
              ? { action, helperId: personId }
              : undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !online || !values) return;
    const key = JSON.stringify(values);
    if (attempt.current?.key !== key)
      attempt.current = { key, decisionId: crypto.randomUUID() };
    void onSave({
      ...values,
      taskId: editor.task.id,
      revision: editor.task.revision,
      weekStart: editor.weekStart,
      decisionId: attempt.current.decisionId,
    });
  }

  return (
    <div className={styles.dialogContent} ref={area}>
      {action ? (
        <form className={styles.dialogContent} onSubmit={submit}>
          {action === "SPLIT" ? (
            <TaskSplitFields
              title={splitTitle}
              dueDate={splitDueDate}
              today={data.period.today}
              holidays={data.holidays}
              disabled={busy}
              onTitleChange={setSplitTitle}
              onDueDateChange={setSplitDueDate}
            />
          ) : action === "NEW_DATE" ? (
            <DatePicker
              value={dueDate}
              onValueChange={setDueDate}
              label={t("actions.NEW_DATE")}
              today={data.period.today}
              holidays={data.holidays}
              locale={locale}
              disabled={busy}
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
          ) : action === "DROP" ? (
            <Field id={id} label={t("dropReason")}>
              <Textarea
                id={id}
                value={reason}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
              />
            </Field>
          ) : (
            <Field id={id} label={t("choosePerson")}>
              <Select
                id={id}
                value={personId}
                placeholder={t("choosePerson")}
                disabled={busy}
                options={people.map((person) => ({
                  value: person.id,
                  label: name(person),
                }))}
                onValueChange={setPersonId}
              />
            </Field>
          )}
          {!online && <p role="status">{t("offlineDecision")}</p>}
          <div className={styles.dialogActions}>
            {actions.length > 1 && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => choose(undefined)}
              >
                {t("previous")}
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              disabled={busy || !online || !values}
            >
              {action === "SPLIT" ? splitMessages("save") : t("saveDecision")}
            </Button>
          </div>
        </form>
      ) : (
        <div className={styles.choices}>
          {actions.map((item) => (
            <Button key={item} onClick={() => choose(item)}>
              {t(`actions.${item}`)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
