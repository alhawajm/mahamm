"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { Skeleton } from "../../components/ui/content";
import {
  Button,
  Checkbox,
  Field,
  Input,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { Sheet, useToast } from "../../components/ui/overlays";
import {
  maximumRecurrenceWeeks,
  recurrenceWeekdays,
  taskRecurrenceInputSchema,
  type TaskRecurrenceInput,
} from "../../lib/task-recurrence";
import {
  addCalendarDays,
  calendarWeekday,
  startOfWorkWeek,
} from "../../lib/time";
import { MyDayApiError } from "../my-day/data";
import { formatDate } from "../my-day/task-row";
import {
  recurrenceAccessDenied,
  useDetailRecurrence,
} from "./detail-recurrence-data";
import styles from "./task-detail-view.module.css";

type RepeatRule = {
  weekdays: number[];
  everyNWeeks: number;
  nextDueDate?: string;
};

export function DetailRecurrence({
  actorId,
  taskId,
  dueDate,
  today,
  online,
  busy,
  opener,
  onClose,
}: {
  actorId: string;
  taskId: string;
  dueDate: string | null;
  today: string;
  online: boolean;
  busy: boolean;
  opener: RefObject<HTMLButtonElement | null>;
  onClose(): void;
}) {
  const t = useTranslations("TaskDetail.repeat");
  const ui = useTranslations("Ui");
  const locale = useLocale();
  const toast = useToast();
  const { query, mutation } = useDetailRecurrence(actorId, taskId, online);
  const submitting = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const [showLoading, setShowLoading] = useState(false);
  const disabled = busy || mutation.isPending;

  useEffect(() => {
    if (!query.isLoading) return;
    const timer = window.setTimeout(() => setShowLoading(true), 150);
    return () => window.clearTimeout(timer);
  }, [query.isLoading]);

  const preserveRetryFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement !== button) return;
      queueMicrotask(() => {
        if (!button.isConnected && document.activeElement === document.body)
          (
            content.current?.querySelector<HTMLElement>('[role="checkbox"]') ??
            content.current
          )?.focus();
      });
    };
  }, []);

  async function apply(input: TaskRecurrenceInput) {
    if (!online || disabled || !query.data?.canManage || submitting.current)
      return;
    submitting.current = true;
    try {
      const result = await mutation.mutateAsync(input);
      if (!result.canManage) {
        toast({ message: t("unavailable"), tone: "error" });
        return;
      }
      onClose();
      const message =
        input.action === "STOP"
          ? t("stopped")
          : result.rule
            ? t("savedNextDue", {
                date: formatDate(result.rule.nextDueDate, locale, {
                  dateStyle: "medium",
                }),
              })
            : t("saved");
      toast({ message });
    } catch (error) {
      const status = error instanceof MyDayApiError ? error.status : 0;
      const message = recurrenceAccessDenied(status)
        ? "unavailable"
        : status === 409
          ? "changed"
          : "couldNotSave";
      toast({ message: t(message), tone: "error" });
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Sheet
      trigger={null}
      open
      title={t("title")}
      description={t("description")}
      closeLabel={ui("close")}
      onOpenChange={(open) => {
        if (!open && !submitting.current) onClose();
      }}
      onCloseAutoFocus={(event) => {
        const trigger = opener.current;
        if (!trigger?.isConnected || trigger.disabled) return;
        event.preventDefault();
        trigger.focus({ preventScroll: true });
      }}
    >
      <div
        className={styles.form}
        ref={content}
        tabIndex={-1}
        aria-busy={query.isLoading || undefined}
      >
        {!online && (
          <p className={styles.problem} role="status">
            {t("offline")}
          </p>
        )}
        {query.isError && online && (
          <div className={styles.form}>
            <p className={styles.problem} role="alert">
              {t("couldNotLoad")}
            </p>
            <div className={styles.formActions}>
              <Button
                ref={preserveRetryFocus}
                aria-disabled={query.isFetching || undefined}
                onClick={() => {
                  if (!query.isFetching) void query.refetch();
                }}
              >
                {t("retry")}
              </Button>
            </div>
          </div>
        )}
        {query.isLoading && showLoading && (
          <Skeleton kind="row" label={t("loading")} />
        )}
        {(query.data === null || query.data?.canManage === false) && (
          <p className={styles.problem} role="status">
            {t("unavailable")}
          </p>
        )}
        {query.data?.canManage && (
          <RepeatForm
            rule={query.data.rule}
            dueDate={dueDate}
            today={today}
            online={online}
            busy={disabled}
            onApply={apply}
          />
        )}
      </div>
    </Sheet>
  );
}

function RepeatForm({
  rule,
  dueDate,
  today,
  online,
  busy,
  onApply,
}: {
  rule: RepeatRule | null;
  dueDate: string | null;
  today: string;
  online: boolean;
  busy: boolean;
  onApply(input: TaskRecurrenceInput): Promise<void>;
}) {
  const t = useTranslations("TaskDetail.repeat");
  const locale = useLocale();
  const intervalId = useId();
  const [weekdays, setWeekdays] = useState<number[]>(() => {
    if (rule)
      return recurrenceWeekdays.filter((day) => rule.weekdays.includes(day));
    const weekday = dueDate ? calendarWeekday(dueDate) : -1;
    return recurrenceWeekdays.filter((day) => day === weekday);
  });
  const [interval, setInterval] = useState(String(rule?.everyNWeeks ?? 1));
  const [wasConfigured] = useState(Boolean(rule));
  const everyNWeeks = Number(interval);
  const validInterval =
    Number.isInteger(everyNWeeks) &&
    everyNWeeks >= 1 &&
    everyNWeeks <= maximumRecurrenceWeeks;
  const draft = taskRecurrenceInputSchema.safeParse({
    action: "SAVE",
    everyNWeeks,
    weekdays,
  });
  const olderSettings =
    rule &&
    !taskRecurrenceInputSchema.safeParse({
      action: "SAVE",
      everyNWeeks: rule.everyNWeeks,
      weekdays: rule.weekdays,
    }).success;
  const unchanged =
    rule?.everyNWeeks === everyNWeeks &&
    rule.weekdays.length === weekdays.length &&
    rule.weekdays.every((day) => weekdays.includes(day));
  const weekStart = startOfWorkWeek(today);
  const nextDueDate = rule?.nextDueDate;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.success && online && !busy && !unchanged)
      void onApply(draft.data);
  }

  return (
    <form
      className={styles.form}
      aria-busy={busy || undefined}
      onSubmit={submit}
    >
      <fieldset className={styles.recurrenceDays} disabled={busy}>
        <legend>{t("days")}</legend>
        <div className={styles.recurrenceChoices}>
          {recurrenceWeekdays.map((day) => (
            <Checkbox
              key={day}
              label={formatDate(addCalendarDays(weekStart, day), locale, {
                weekday: "long",
              })}
              checked={weekdays.includes(day)}
              disabled={busy}
              onCheckedChange={(checked) =>
                setWeekdays((current) =>
                  checked === true
                    ? [...new Set([...current, day])].sort(
                        (left, right) => left - right,
                      )
                    : current.filter((value) => value !== day),
                )
              }
            />
          ))}
        </div>
      </fieldset>
      <div className={styles.recurrenceInterval}>
        <Field
          id={intervalId}
          label={t("interval")}
          error={
            validInterval || !interval
              ? undefined
              : t("intervalRange", { max: maximumRecurrenceWeeks })
          }
        >
          <Input
            id={intervalId}
            type="number"
            inputMode="numeric"
            min={1}
            max={maximumRecurrenceWeeks}
            step={1}
            value={interval}
            invalid={!validInterval && Boolean(interval)}
            aria-describedby={
              !validInterval && interval
                ? fieldDescriptionId(intervalId)
                : undefined
            }
            disabled={busy}
            onChange={(event) => setInterval(event.target.value)}
          />
        </Field>
      </div>
      {olderSettings && (
        <p className={styles.recurrenceNext}>{t("olderSettings")}</p>
      )}
      {nextDueDate && (unchanged || olderSettings) && (
        <p className={styles.recurrenceNext}>
          {t.rich("nextDue", {
            date: () => (
              <time dateTime={nextDueDate}>
                {formatDate(nextDueDate, locale, { dateStyle: "medium" })}
              </time>
            ),
          })}
        </p>
      )}
      <div className={styles.formActions}>
        {(rule || (busy && wasConfigured)) && (
          <Button
            variant="ghost"
            aria-disabled={!online || busy || undefined}
            onClick={() => {
              if (online && !busy) void onApply({ action: "STOP" });
            }}
          >
            {t("stop")}
          </Button>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={!online || busy || !draft.success || unchanged}
        >
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
