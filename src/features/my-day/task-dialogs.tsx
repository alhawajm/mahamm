"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
  type RefObject,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button, Field, Select, Textarea } from "../../components/ui/controls";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet } from "../../components/ui/overlays";
import type { MyDay, MyDayTask } from "../../lib/my-day";
import type { TaskDetailPerson } from "../../lib/task-detail";
import {
  taskWipActorHeader,
  taskWipOptionsSchema,
} from "../../lib/task-lifecycle";
import { taskApiError, type MyDayAction } from "./data";
import styles from "./my-day-screen.module.css";
import { personName, type FormCommand } from "./task-row";

export type ActionProblem = "couldNotSave" | "changed" | "noAccess" | "offline";
type ActionTask = Pick<
  MyDayTask,
  "id" | "title" | "dueDate" | "ownerId" | "requesterId" | "isPrivate"
>;
type ActionCalendar = Pick<MyDay, "today" | "holidays" | "people">;
export type BlockReasonEditorProps = {
  id: string;
  disabled: boolean;
  people: readonly TaskDetailPerson[];
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onChange(value: string, mentionIds: string[]): void;
};

export function TaskActionSheet({
  actorId,
  task,
  day,
  command,
  online,
  busy,
  BlockReasonEditor,
  blockReasonPeople = [],
  onSubmit,
  onClose,
  onCloseAutoFocus,
}: {
  actorId: string;
  task: ActionTask;
  day: ActionCalendar;
  command: FormCommand | "WIP";
  online: boolean;
  busy: boolean;
  BlockReasonEditor?: ComponentType<BlockReasonEditorProps>;
  blockReasonPeople?: readonly TaskDetailPerson[];
  onSubmit(input: MyDayAction): Promise<ActionProblem | undefined>;
  onClose(): void;
  onCloseAutoFocus?(event: Event): void;
}) {
  const t = useTranslations("MyDay");
  const ui = useTranslations("Ui");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const [date, setDate] = useState(task.dueDate ?? day.today);
  const [message, setMessage] = useState("");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [person, setPerson] = useState(
    command === "SEND_FOR_REVIEW" &&
      task.requesterId !== task.ownerId &&
      !task.isPrivate &&
      day.people.some(({ id }) => id === task.requesterId)
      ? task.requesterId
      : "",
  );
  const [problem, setProblem] = useState<ActionProblem>();
  const [choosingPause, setChoosingPause] = useState(false);
  const [pauseTaskId, setPauseTaskId] = useState("");
  const submitting = useRef(false);
  const textFocus = useRef<HTMLTextAreaElement>(null);
  const pauseButton = useRef<HTMLButtonElement>(null);
  const fieldId = useId();
  const wip = command === "WIP";
  const alternatives = useQuery({
    queryKey: ["wip-options", actorId, task.id],
    enabled: wip && online,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `/api/tasks/${encodeURIComponent(task.id)}/status`,
        {
          cache: "no-store",
          headers: { [taskWipActorHeader]: actorId },
          signal,
        },
      );
      if (!response.ok) throw await taskApiError(response);
      return taskWipOptionsSchema.parse(await response.json());
    },
  });
  const pauseOptions =
    alternatives.isSuccess && !alternatives.isFetching
      ? alternatives.data.pauseOptions
      : [];
  useEffect(() => {
    if (choosingPause) document.getElementById(fieldId)?.focus();
  }, [choosingPause, fieldId]);
  const schedule = command === "SCHEDULE";
  const personField = command === "SEND_FOR_REVIEW" || command === "HAND_OVER";
  const textField = !schedule && !personField && !wip;
  const eligiblePeople = day.people.filter(({ id }) =>
    command === "HAND_OVER"
      ? id !== task.ownerId
      : !task.isPrivate || id === task.ownerId,
  );
  const actionLabel = wip
    ? t(choosingPause ? "dialogs.pauseAndStart" : "dialogs.startAnyway")
    : t(`action.${command}`);

  function draft(): MyDayAction {
    switch (command) {
      case "WIP":
        return choosingPause
          ? { action: "START", startAnyway: false, pauseTaskId }
          : { action: "START", startAnyway: true };
      case "SCHEDULE":
        return { action: command, dueDate: date };
      case "HAND_OVER":
        return { action: command, ownerId: person };
      case "SEND_FOR_REVIEW":
        return { action: command, reviewerId: person };
      case "RETURN":
        return { action: command, comment: message };
      case "DROP":
        return { action: command, reason: message.trim() };
      case "BLOCK":
        return {
          action: command,
          reason: message.trim(),
          ...(mentionIds.length ? { mentionIds } : {}),
        };
    }
  }

  const unavailable =
    busy ||
    !online ||
    (choosingPause && !pauseOptions.some(({ id }) => id === pauseTaskId)) ||
    (personField && !person) ||
    (textField && !message.trim());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unavailable || submitting.current) return;
    submitting.current = true;
    setProblem(undefined);
    try {
      const outcome = await onSubmit(draft());
      setProblem(outcome);
      if (
        wip &&
        choosingPause &&
        (outcome === "changed" || outcome === "noAccess")
      ) {
        setPauseTaskId("");
        void alternatives.refetch();
      }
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
      onCloseAutoFocus={onCloseAutoFocus}
      initialFocusRef={textField ? textFocus : undefined}
    >
      <form className={styles.form} onSubmit={submit}>
        {wip && choosingPause && (
          <Field id={fieldId} label={t("dialogs.pauseTask")}>
            <Select
              id={fieldId}
              value={pauseTaskId}
              onValueChange={setPauseTaskId}
              disabled={busy || !online}
              placeholder={t("dialogs.chooseTask")}
              options={pauseOptions.map(({ id, title }) => ({
                value: id,
                label: title,
              }))}
            />
          </Field>
        )}
        {wip && online && alternatives.isError && (
          <p className={styles.notice} role="status">
            {t("dialogs.pauseOptionsError")}
          </p>
        )}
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
            {command === "BLOCK" && BlockReasonEditor ? (
              <BlockReasonEditor
                id={fieldId}
                inputRef={textFocus}
                disabled={busy}
                people={blockReasonPeople}
                onChange={(value, ids) => {
                  setMessage(value);
                  setMentionIds(ids);
                }}
              />
            ) : (
              <Textarea
                id={fieldId}
                ref={textFocus}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                disabled={busy}
                required
                rows={3}
              />
            )}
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
          <Button
            variant={wip ? "ghost" : "secondary"}
            onClick={
              choosingPause
                ? () => {
                    setChoosingPause(false);
                    requestAnimationFrame(() => pauseButton.current?.focus());
                  }
                : onClose
            }
            disabled={busy}
          >
            {choosingPause ? t("dialogs.pauseBack") : t("cancel")}
          </Button>
          {wip && !choosingPause && pauseOptions.length > 0 && (
            <Button
              ref={pauseButton}
              variant="secondary"
              onClick={() => setChoosingPause(true)}
              disabled={busy || !online}
            >
              {t("dialogs.pauseOne")}
            </Button>
          )}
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
