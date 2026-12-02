"use client";

import { Day, DayPicker, type DayProps } from "@daypicker/react";
import { ar, enUS } from "@daypicker/react/locale";
import { useQuery } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { createContext, useContext, useState } from "react";
import { Skeleton } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import {
  CalendarChevron,
  dateForCalendar,
} from "../../components/ui/date-picker";
import picker from "../../components/ui/date-picker.module.css";
import {
  taskCalendarActorHeader,
  taskCalendarKey,
  taskCalendarMonthSchema,
  taskCalendarSchema,
  type TaskCalendar,
} from "../../lib/task-calendar";
import { BUSINESS_TZ, todayInBusinessTz } from "../../lib/time";
import { useCaptureControls } from "../capture/provider";
import styles from "./task-calendar-screen.module.css";

const calendarCounts = createContext<ReadonlyMap<string, number>>(new Map());

function CalendarTaskDay(props: DayProps) {
  const counts = useContext(calendarCounts);
  const count = counts.get(todayInBusinessTz(props.day.date));
  return (
    <Day {...props} data-has-tasks={Boolean(count) || undefined}>
      {props.children}
      {count && (
        <span aria-hidden="true" className={styles.count} dir="ltr">
          {count}
        </span>
      )}
    </Day>
  );
}

async function readMonth(actorId: string, month: string, signal: AbortSignal) {
  const params = new URLSearchParams({ month });
  const response = await fetch(`/api/calendar?${params}`, {
    signal,
    cache: "no-store",
    headers: { [taskCalendarActorHeader]: actorId },
  });
  if ([401, 403, 404].includes(response.status)) return null;
  if (!response.ok) throw new Error("Calendar request failed");
  const data = taskCalendarSchema.parse(await response.json());
  return data.actorId === actorId && data.month === month ? data : null;
}

function CalendarTaskList({ tasks }: { tasks: TaskCalendar["tasks"] }) {
  const ui = useTranslations("Ui");
  const details = useTranslations("TaskDetail");
  return (
    <ul className={styles.tasks}>
      {tasks.map((task) => (
        <li key={task.id} className={styles.task}>
          <Link
            className={styles.taskLink}
            href={`/tasks/${encodeURIComponent(task.id)}`}
            aria-labelledby={`calendar-task-title-${task.id}`}
            aria-describedby={`calendar-task-facts-${task.id}`}
            prefetch={false}
          >
            <bdi
              id={`calendar-task-title-${task.id}`}
              className={styles.taskTitle}
              dir="auto"
            >
              {task.title}
            </bdi>
          </Link>
          <span
            id={`calendar-task-facts-${task.id}`}
            className={styles.taskFacts}
          >
            <span>{ui(`status.${task.status}`)}</span>
            {task.dueTime && (
              <time dateTime={task.dueTime} dir="ltr">
                {task.dueTime}
              </time>
            )}
            {task.project && <bdi dir="auto">{task.project.name}</bdi>}
            {task.isPrivate && (
              <span className={styles.privateLabel}>
                <LockKeyhole size={14} aria-hidden="true" />
                {details("private")}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function TaskCalendarScreen({
  actorId,
  today,
  initialData,
}: {
  actorId: string;
  today: string;
  initialData?: TaskCalendar;
}) {
  const t = useTranslations("TaskCalendar");
  const dateLabels = useTranslations("Ui.date");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const { online } = useCaptureControls();
  const [selectedDate, selectDate] = useState(today);
  const month = selectedDate.slice(0, 7);
  const query = useQuery({
    queryKey: [...taskCalendarKey(actorId), month],
    queryFn: ({ signal }) => readMonth(actorId, month, signal),
    initialData: initialData?.month === month ? initialData : undefined,
    enabled: online,
    refetchOnMount: "always",
    gcTime: 0,
  });
  const data = online && !query.isError ? query.data : undefined;
  const currentToday = query.data?.today ?? today;
  const counts = new Map<string, number>();
  for (const { dueDate } of data?.tasks ?? [])
    counts.set(dueDate, (counts.get(dueDate) ?? 0) + 1);
  const holidaySet = new Set(data?.holidays);
  const tasks =
    data?.tasks.filter(({ dueDate }) => dueDate === selectedDate) ?? [];
  const options = {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: BUSINESS_TZ,
  } as const;
  const language = locale === "ar" ? "ar-BH" : "en-GB";
  const fullDate = new Intl.DateTimeFormat(language, {
    ...options,
    dateStyle: "full",
  });
  const monthLabel = new Intl.DateTimeFormat(language, {
    ...options,
    year: "numeric",
    month: "long",
  });
  const weekdayLabel = new Intl.DateTimeFormat(language, {
    ...options,
    weekday: "short",
  });
  const dayLabel = new Intl.DateTimeFormat(language, {
    ...options,
    day: "numeric",
  });

  function changeMonth(date: Date) {
    const value = taskCalendarMonthSchema.safeParse(
      todayInBusinessTz(date).slice(0, 7),
    );
    if (!value.success) return;
    selectDate(
      currentToday.startsWith(value.data) ? currentToday : `${value.data}-01`,
    );
  }

  return (
    <div className={styles.screen}>
      <header className={styles.header}>
        <div>
          <h1>{t("title")}</h1>
          <p>{t("description")}</p>
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={selectedDate === currentToday}
          onClick={() => selectDate(currentToday)}
        >
          {dateLabels("today")}
        </Button>
      </header>
      <div className={styles.layout}>
        <section
          className={styles.monthPanel}
          aria-label={t("monthNavigation")}
        >
          <calendarCounts.Provider value={counts}>
            <DayPicker
              mode="single"
              required
              today={dateForCalendar(currentToday)}
              selected={dateForCalendar(selectedDate)}
              month={dateForCalendar(`${month}-01`)}
              onMonthChange={changeMonth}
              onSelect={(date) => selectDate(todayInBusinessTz(date))}
              locale={locale === "ar" ? ar : enUS}
              lang={locale}
              dir={locale === "ar" ? "rtl" : "ltr"}
              numerals="latn"
              timeZone={BUSINESS_TZ}
              noonSafe
              weekStartsOn={0}
              navLayout="after"
              startMonth={dateForCalendar("0001-01-01")}
              endMonth={dateForCalendar("9999-12-31")}
              labels={{
                labelPrevious: () => dateLabels("previousMonth"),
                labelNext: () => dateLabels("nextMonth"),
                labelDayButton: (date, modifiers) => {
                  const day = todayInBusinessTz(date);
                  const count = counts.get(day) ?? 0;
                  return [
                    fullDate.format(date),
                    modifiers.today ? dateLabels("today") : null,
                    holidaySet.has(day) ? dateLabels("holiday") : null,
                    data
                      ? t("taskCount", { count, number: String(count) })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                },
              }}
              formatters={{
                formatCaption: (date) => monthLabel.format(date),
                formatDay: (date) => dayLabel.format(date),
                formatWeekdayName: (date) => weekdayLabel.format(date),
              }}
              components={{ Chevron: CalendarChevron, Day: CalendarTaskDay }}
              classNames={{
                root: styles.calendar,
                months: styles.calendar,
                month: picker.month,
                month_caption: picker.caption,
                caption_label: picker.captionLabel,
                nav: picker.navigation,
                button_previous: picker.navigationButton,
                button_next: picker.navigationButton,
                chevron: picker.chevron,
                month_grid: picker.grid,
                weekday: picker.weekday,
                day: `${picker.day} ${styles.dateCell}`,
                day_button: `${picker.dayButton} ${styles.dayButton}`,
                selected: picker.selected,
                today: picker.today,
                outside: picker.outside,
                hidden: picker.hidden,
              }}
            />
          </calendarCounts.Provider>
        </section>
        <section
          className={styles.agenda}
          aria-labelledby="calendar-agenda-heading"
        >
          <h2 id="calendar-agenda-heading">
            <time dateTime={selectedDate}>
              {fullDate.format(dateForCalendar(selectedDate))}
            </time>
          </h2>
          {holidaySet.has(selectedDate) && (
            <p className={styles.holiday}>{dateLabels("holiday")}</p>
          )}
          {data === null ? (
            <p className={styles.notice} role="alert">
              {t("unavailable")}
            </p>
          ) : !online ? (
            <p className={styles.notice} role="status">
              {t("offline")}
            </p>
          ) : query.isError ? (
            <div className={styles.notice} role="alert">
              <p>{t("loadError")}</p>
              <Button onClick={() => void query.refetch()}>{t("retry")}</Button>
            </div>
          ) : !data ? (
            <div className={styles.notice} aria-busy="true">
              <Skeleton kind="row" label={t("loading")} />
            </div>
          ) : tasks.length ? (
            <CalendarTaskList tasks={tasks} />
          ) : (
            <p className={styles.notice}>{t("empty")}</p>
          )}
        </section>
      </div>
    </div>
  );
}
