"use client";

import { TZDate } from "@date-fns/tz";
import { DayPicker, type ChevronProps } from "@daypicker/react";
import { ar, enUS } from "@daypicker/react/locale";
import { CalendarDays } from "lucide-react";
import * as Popover from "radix-ui/popover";
import { useId, useRef, useState, type RefObject } from "react";
import {
  addWorkingDays,
  BUSINESS_TZ,
  isWorkingDay,
  todayInBusinessTz,
} from "../../lib/time";
import { DirectionalIcon } from "../directional-icon";
import { calendarQuickDates } from "./calendar-dates";
import { Button } from "./basic-controls";
import styles from "./date-picker.module.css";

export interface DatePickerLabels {
  today: string;
  tomorrow: string;
  thursday: string;
  nextWeek: string;
  pick: string;
  nonWorking: string;
  holiday: string;
  previousMonth: string;
  nextMonth: string;
}

export interface DatePickerProps {
  value?: string;
  onValueChange: (date: string) => void;
  label: string;
  /** Explicit business date in YYYY-MM-DD; the picker never reads the clock. */
  today: string;
  holidays?: readonly string[];
  locale: "en" | "ar";
  disabled?: boolean;
  labels: DatePickerLabels;
  /** The caller owns the trigger and mounts this picker only while it is open. */
  anchor?: {
    button: RefObject<HTMLButtonElement | null>;
    contentId: string;
    close(): void;
  };
}

const noHolidays: ReadonlySet<string> = new Set();

export function dateForCalendar(date: string): TZDate {
  // Date-only display surrogate. Noon avoids historical midnight transitions.
  return new TZDate(`${date}T12:00:00.000Z`, BUSINESS_TZ);
}

export function CalendarChevron({
  orientation,
  className,
  style,
}: ChevronProps) {
  // navLayout="after" supplies logical left/right; DirectionalIcon mirrors once.
  return (
    <DirectionalIcon
      name={orientation === "left" ? "chevron-left" : "chevron-right"}
      className={className}
      style={style}
      size={20}
    />
  );
}

/** A controlled calendar field; holidays and weekends warn without blocking selection. */
export function DatePicker({
  value,
  onValueChange,
  label,
  today,
  holidays = [],
  locale,
  disabled = false,
  labels,
  anchor,
}: DatePickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const returnFocus = useRef(true);
  const holidaySet = new Set(holidays);
  const quickDates = calendarQuickDates(today, holidays);
  if (value !== undefined) addWorkingDays(value, 0, holidaySet);
  const todayDate = dateForCalendar(today);
  const selected = value ? dateForCalendar(value) : undefined;
  const [month, setMonth] = useState<Date>(() => selected ?? todayDate);
  const language = locale === "ar" ? "ar-BH" : "en-GB";
  const formatting = {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: BUSINESS_TZ,
  } as const;
  const fullDate = new Intl.DateTimeFormat(language, {
    ...formatting,
    dateStyle: "full",
  });
  const selectedDate = new Intl.DateTimeFormat(language, {
    ...formatting,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const monthLabel = new Intl.DateTimeFormat(language, {
    ...formatting,
    month: "long",
    year: "numeric",
  });
  const weekdayLabel = new Intl.DateTimeFormat(language, {
    ...formatting,
    weekday: "short",
  });
  const dayLabel = new Intl.DateTimeFormat(language, {
    ...formatting,
    day: "numeric",
  });
  const quickPicks = (
    ["today", "tomorrow", "thursday", "nextWeek"] as const
  ).map((key) => ({ label: labels[key], date: quickDates[key] }));
  const warning = value
    ? holidaySet.has(value)
      ? labels.holiday
      : !isWorkingDay(value, holidaySet)
        ? labels.nonWorking
        : undefined
    : undefined;

  function choose(date: string) {
    onValueChange(date);
    if (anchor) anchor.close();
    else setOpen(false);
  }

  const popup = (
    <Popover.Root
      open={(Boolean(anchor) || open) && !disabled}
      onOpenChange={(next) => {
        if (anchor) {
          if (!next) anchor.close();
          return;
        }
        if (next) setMonth(selected ?? todayDate);
        setOpen(next);
      }}
    >
      {anchor ? (
        <Popover.Anchor virtualRef={anchor.button} />
      ) : (
        <Popover.Trigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={disabled}
            className={styles.trigger}
            aria-labelledby={`${id}-label ${id}-value`}
            aria-describedby={warning ? `${id}-warning` : undefined}
          >
            <CalendarDays size={20} strokeWidth={1.75} aria-hidden="true" />
            <span id={`${id}-value`}>
              {selected ? selectedDate.format(selected) : labels.pick}
            </span>
          </Button>
        </Popover.Trigger>
      )}
      <Popover.Portal>
        <Popover.Content
          className={styles.content}
          align="start"
          sideOffset={8}
          collisionPadding={16}
          {...(anchor ? { id: anchor.contentId } : {})}
          aria-label={anchor ? label : undefined}
          aria-labelledby={anchor ? undefined : `${id}-label`}
          aria-describedby={`${id}-legend`}
          dir={locale === "ar" ? "rtl" : "ltr"}
          lang={locale}
          onInteractOutside={
            anchor
              ? (event) => {
                  if (
                    event.target instanceof Node &&
                    anchor.button.current?.contains(event.target)
                  )
                    event.preventDefault();
                  else returnFocus.current = false;
                }
              : undefined
          }
          onCloseAutoFocus={
            anchor
              ? (event) => {
                  event.preventDefault();
                  if (returnFocus.current)
                    anchor.button.current?.focus({ preventScroll: true });
                }
              : undefined
          }
        >
          <div className={styles.quickPicks}>
            {quickPicks.map((pick, index) => (
              <Button
                key={index}
                type="button"
                variant="ghost"
                size="lg"
                className={styles.quickPick}
                onClick={() => choose(pick.date)}
              >
                {pick.label}
              </Button>
            ))}
          </div>
          <DayPicker
            mode="single"
            required
            autoFocus
            today={todayDate}
            selected={selected}
            month={month}
            onMonthChange={setMonth}
            onSelect={(date) => choose(todayInBusinessTz(date))}
            locale={locale === "ar" ? ar : enUS}
            lang={locale}
            dir={locale === "ar" ? "rtl" : "ltr"}
            numerals="latn"
            timeZone={BUSINESS_TZ}
            noonSafe
            weekStartsOn={0}
            navLayout="after"
            fixedWeeks
            startMonth={dateForCalendar("0001-01-01")}
            endMonth={dateForCalendar("9999-12-31")}
            labels={{
              labelPrevious: () => labels.previousMonth,
              labelNext: () => labels.nextMonth,
              labelDayButton: (date, modifiers) =>
                [
                  fullDate.format(date),
                  modifiers.today ? labels.today : undefined,
                  modifiers.holiday ? labels.holiday : undefined,
                  modifiers.nonWorking ? labels.nonWorking : undefined,
                ]
                  .filter(Boolean)
                  .join(" · "),
            }}
            formatters={{
              formatCaption: (date) => monthLabel.format(date),
              formatDay: (date) => dayLabel.format(date),
              formatWeekdayName: (date) => weekdayLabel.format(date),
            }}
            components={{ Chevron: CalendarChevron }}
            modifiers={{
              holiday: (date) => holidaySet.has(todayInBusinessTz(date)),
              working: (date) =>
                isWorkingDay(todayInBusinessTz(date), holidaySet),
              nonWorking: (date) =>
                !isWorkingDay(todayInBusinessTz(date), noHolidays),
            }}
            modifiersClassNames={{
              holiday: styles.holiday,
              working: styles.working,
              nonWorking: styles.nonWorking,
            }}
            classNames={{
              root: styles.calendar,
              months: styles.months,
              month: styles.month,
              month_caption: styles.caption,
              caption_label: styles.captionLabel,
              nav: styles.navigation,
              button_previous: styles.navigationButton,
              button_next: styles.navigationButton,
              chevron: styles.chevron,
              month_grid: styles.grid,
              weekday: styles.weekday,
              day: styles.day,
              day_button: styles.dayButton,
              selected: styles.selected,
              today: styles.today,
              outside: styles.outside,
              hidden: styles.hidden,
            }}
          />
          <div id={`${id}-legend`} className={styles.legend}>
            <span className={styles.holidayLegend}>{labels.holiday}</span>
            <span className={styles.nonWorkingLegend}>{labels.nonWorking}</span>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
  if (anchor) return popup;
  return (
    <div className={styles.field}>
      <span id={`${id}-label`} className={styles.label}>
        {label}
      </span>
      {popup}
      {warning && (
        <span id={`${id}-warning`} className={styles.warning} role="status">
          {warning}
        </span>
      )}
    </div>
  );
}
