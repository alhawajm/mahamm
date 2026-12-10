"use client";

import {
  CalendarDays,
  ClipboardCheck,
  Ellipsis,
  Flag,
  Folder,
  RefreshCw,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import * as DropdownMenu from "radix-ui/dropdown-menu";
import { useDirection } from "radix-ui/direction";
import { memo, useMemo, useRef, useState } from "react";
import {
  TaskRow,
  type Status,
  type StatusLabels,
} from "../../components/ui/content";
import { Button } from "../../components/ui/basic-controls";
import type { MyDay, MyDaySection, MyDayTask } from "../../lib/my-day";
import { acceptedTaskNeedsDecision } from "../../lib/needs-decision";
import {
  addCalendarDays,
  calendarDateToStorage,
  deadlineInstant,
  workingDaysBetween,
} from "../../lib/time";
import type { MyDayAction } from "./data";
import styles from "./my-day-screen.module.css";

export type TaskCommand = MyDayAction["action"];
export type FormCommand = Extract<
  TaskCommand,
  "SEND_FOR_REVIEW" | "RETURN" | "DROP" | "BLOCK" | "SCHEDULE" | "HAND_OVER"
>;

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

const dateFormats = new Map<string, Intl.DateTimeFormat>();

export function formatDate(
  date: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
) {
  const language = locale === "ar" ? "ar-BH" : "en-GB";
  const key = `${language}:${JSON.stringify(options)}`;
  let formatter = dateFormats.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(language, {
      ...options,
      calendar: "gregory",
      numberingSystem: "latn",
      timeZone: "UTC",
    });
    dateFormats.set(key, formatter);
  }
  const label = formatter.format(calendarDateToStorage(date));
  // Node and WebKit disagree on the separator after an English full weekday.
  return language === "en-GB" && options.dateStyle === "full"
    ? label.replace(/^([^,\s]+),?\s+/u, "$1, ")
    : label;
}

export function personName(person: MyDay["people"][number], locale: string) {
  return locale === "ar" ? person.nameAr || person.nameEn : person.nameEn;
}

const transitionCommands = {
  TODO: ["START", "COMPLETE", "DROP"],
  IN_PROGRESS: ["COMPLETE", "PAUSE", "SEND_FOR_REVIEW", "DROP"],
  IN_REVIEW: ["DROP"],
  DONE: ["REOPEN"],
  DROPPED: ["REOPEN"],
} as const satisfies Readonly<Record<Status, readonly TaskCommand[]>>;

export function taskCommands(
  task: Pick<
    MyDayTask,
    | "status"
    | "isBlocked"
    | "canReview"
    | "canTransition"
    | "canSchedule"
    | "canHandOver"
    | "splitRevision"
  >,
): TaskCommand[] {
  const commands: TaskCommand[] = [];
  const open = task.status !== "DONE" && task.status !== "DROPPED";
  if (task.status === "IN_REVIEW" && task.canReview) {
    commands.push("APPROVE", "RETURN");
  }
  if (task.canTransition) {
    commands.push(...transitionCommands[task.status]);
    if (open) commands.push(task.isBlocked ? "UNBLOCK" : "BLOCK");
  }
  if (open && task.canSchedule) commands.push("SCHEDULE");
  if (open && task.canHandOver) commands.push("HAND_OVER");
  if (open && task.splitRevision) commands.push("SPLIT");
  return commands;
}

const targetStatus: Partial<Record<TaskCommand, Status>> = {
  START: "IN_PROGRESS",
  PAUSE: "TODO",
  COMPLETE: "DONE",
  SEND_FOR_REVIEW: "IN_REVIEW",
  APPROVE: "DONE",
  RETURN: "IN_PROGRESS",
  DROP: "DROPPED",
  REOPEN: "TODO",
};

function RelativeDue({
  task,
  day,
}: {
  task: MyDayTask;
  day: Pick<MyDay, "now" | "today" | "holidays">;
}) {
  const locale = useLocale();
  const t = useTranslations("MyDay");
  const dateText = useTranslations("Ui.date");
  if (!task.dueDate) return null;
  const date = task.dueDate;
  const overdue =
    task.status !== "DONE" &&
    task.status !== "DROPPED" &&
    deadlineInstant(date, task.dueTime) < new Date(day.now);
  const lateDays = overdue
    ? workingDaysBetween(date, day.today, new Set(day.holidays))
    : 0;
  const absolute = formatDate(date, locale, { dateStyle: "full" });
  let label: string;
  if (overdue) label = lateDays ? t("late", { days: lateDays }) : t("pastDue");
  else if (date === day.today) label = dateText("today");
  else if (date === addCalendarDays(day.today, 1)) label = dateText("tomorrow");
  else if (date > day.today && date <= addCalendarDays(day.today, 6)) {
    label = formatDate(date, locale, { weekday: "short" });
  } else {
    label = formatDate(date, locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }
  return (
    <span
      className={styles.due}
      data-overdue={overdue || undefined}
      data-today={date === day.today || undefined}
    >
      <CalendarDays size={14} aria-hidden="true" />
      <time dateTime={date} title={absolute}>
        {label}
      </time>
    </span>
  );
}

function RowMenu({
  actions,
  disabled,
  onAction,
}: {
  actions: readonly TaskCommand[];
  disabled: boolean;
  onAction(action: TaskCommand): void;
}) {
  const t = useTranslations("MyDay");
  const dir = useDirection();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu.Root
      dir={dir}
      open={open}
      onOpenChange={(next) =>
        setOpen(next && !trigger.current?.matches(":disabled"))
      }
    >
      <DropdownMenu.Trigger asChild disabled={disabled}>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          disabled={disabled}
          aria-label={t("more")}
          title={t("more")}
        >
          <Ellipsis size={20} aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className={styles.menu}
          aria-label={t("more")}
        >
          {open &&
            actions.map((action) => (
              <DropdownMenu.Item
                key={action}
                className={styles.menuItem}
                onSelect={(event) => {
                  if (trigger.current?.matches(":disabled")) {
                    event.preventDefault();
                    return;
                  }
                  requestAnimationFrame(() => onAction(action));
                }}
              >
                {t(`action.${action}`)}
              </DropdownMenu.Item>
            ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export const DayTaskRow = memo(function DayTaskRow({
  task,
  actorId,
  now,
  today,
  holidays,
  decisionRules,
  section,
  selected,
  disabled,
  labels,
  statusMenuLabel,
  onTaskAction,
}: Pick<MyDay, "now" | "today" | "holidays" | "decisionRules"> & {
  task: MyDayTask;
  actorId: string;
  section: MyDaySection;
  selected: boolean;
  disabled: boolean;
  labels: StatusLabels;
  statusMenuLabel: string;
  onTaskAction(task: MyDayTask, action: TaskCommand): void;
}) {
  const t = useTranslations("MyDay");
  const plan = useTranslations("DayPlan");
  const locale = useLocale();
  const router = useRouter();
  const href = `/tasks/${encodeURIComponent(task.id)}`;
  const onAction = (action: TaskCommand) => onTaskAction(task, action);
  const actions = taskCommands(task);
  const waitingStatus = section === "waiting" ? labels[task.status] : undefined;
  const meta = useMemo(() => {
    const dateContext = { now, today, holidays, decisionRules };
    const plannedToday = section === "overdue" && task.plannedDate === today;
    const needsDecision = acceptedTaskNeedsDecision(task, dateContext);
    return (
      <>
        {waitingStatus && <span>{waitingStatus}</span>}
        {task.project && (
          <span className={styles.project}>
            <Folder size={14} aria-hidden="true" />
            <bdi dir="auto">{task.project.name}</bdi>
          </span>
        )}
        <RelativeDue day={dateContext} task={task} />
        {plannedToday && <span>{plan("plannedToday")}</span>}
        {task.rolloverCount > 0 && (
          <span
            className={styles.rollover}
            title={t("rollover", { count: task.rolloverCount })}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <bdi aria-hidden="true">{task.rolloverCount}</bdi>
            <span className="sr-only">
              {t("rollover", { count: task.rolloverCount })}
            </span>
          </span>
        )}
        {needsDecision && (
          <span className={styles.rollover}>
            <Flag size={14} aria-hidden="true" />
            {t("needsDecision")}
          </span>
        )}
        {task.checklist.total > 0 && (
          <span title={t("checklist", task.checklist)}>
            <ClipboardCheck size={14} aria-hidden="true" />
            <bdi aria-hidden="true">{t("checklistShort", task.checklist)}</bdi>
            <span className="sr-only">{t("checklist", task.checklist)}</span>
          </span>
        )}
      </>
    );
  }, [
    decisionRules,
    holidays,
    now,
    plan,
    section,
    t,
    task,
    today,
    waitingStatus,
  ]);
  const targets = actions.flatMap((action) => {
    const value = targetStatus[action];
    return value ? [value] : [];
  });
  const has = (action: TaskCommand) => actions.includes(action);
  const next: TaskCommand | undefined = has("START")
    ? "START"
    : task.status === "IN_PROGRESS" && has("COMPLETE")
      ? "COMPLETE"
      : has("REOPEN")
        ? "REOPEN"
        : undefined;
  const menu = actions.length > 0 && (
    <RowMenu actions={actions} disabled={disabled} onAction={onAction} />
  );
  return (
    <TaskRow
      title={task.title}
      status={task.status}
      labels={labels}
      menuLabel={statusMenuLabel}
      selected={selected}
      disabled={disabled}
      compactActions
      startupActions={{ cycle: next, start: "START", complete: "COMPLETE" }}
      ownerId={task.ownerId}
      owner={
        task.ownerId === actorId ? undefined : personName(task.owner, locale)
      }
      workingLabel={section === "today" ? t("workingOn") : false}
      blockedLabel={task.isBlocked ? t("blocked") : undefined}
      priorityLabel={
        task.priority === "NORMAL" ? undefined : t(`priority.${task.priority}`)
      }
      statusChoices={targets}
      href={href}
      onCycle={
        next
          ? () => onAction(next)
          : targets.length
            ? () => router.push(href)
            : undefined
      }
      onStatusChange={(value) => {
        const action = actions.find(
          (candidate) => targetStatus[candidate] === value,
        );
        if (action) requestAnimationFrame(() => onAction(action));
      }}
      onStart={has("START") ? () => onAction("START") : undefined}
      startLabel={t("action.START")}
      onComplete={has("COMPLETE") ? () => onAction("COMPLETE") : undefined}
      completeLabel={t("action.COMPLETE")}
      onSchedule={has("SCHEDULE") ? () => onAction("SCHEDULE") : undefined}
      scheduleLabel={t("action.SCHEDULE")}
      actionMenu={menu}
      meta={meta}
    />
  );
});
