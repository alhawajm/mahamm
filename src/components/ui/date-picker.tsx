"use client";

import { TZDate } from "@date-fns/tz";
import type { ChevronProps } from "@daypicker/react";
import { CalendarDays } from "lucide-react";
import { useTranslations } from "next-intl";
import * as Popover from "radix-ui/popover";
import {
  Component,
  lazy,
  Suspense,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  addWorkingDays,
  BUSINESS_TZ,
  isWorkingDay,
  todayInBusinessTz,
} from "../../lib/time";
import { DirectionalIcon } from "../directional-icon";
import { calendarQuickDates } from "./calendar-dates";
import { Button, Field, fieldDescriptionId, Input } from "./basic-controls";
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
  compact?: boolean;
  labels: DatePickerLabels;
}

const noHolidays: ReadonlySet<string> = new Set();
const noHolidayDates: readonly string[] = [];
const DatePickerCalendar = lazy(() => import("./date-picker-calendar"));

class CalendarLoadBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { unavailable: boolean }
> {
  state = { unavailable: false };

  static getDerivedStateFromError() {
    return { unavailable: true };
  }

  render() {
    return this.state.unavailable ? this.props.fallback : this.props.children;
  }
}

function CalendarLoading() {
  const t = useTranslations("Ui.date");
  return (
    <p className={styles.calendarStatus} role="status">
      {t("calendarLoading")}
    </p>
  );
}

function NativeDatePicker({
  value,
  onValueChange,
}: Pick<DatePickerProps, "value" | "onValueChange">) {
  const id = useId();
  const t = useTranslations("Ui.date");
  return (
    <Field id={id} label={t("pick")} helper={t("calendarFallback")}>
      <Input
        type="date"
        id={id}
        aria-describedby={fieldDescriptionId(id)}
        min="0001-01-01"
        max="9999-12-31"
        defaultValue={value}
        onChange={({ currentTarget }) => {
          if (currentTarget.value && currentTarget.validity.valid)
            onValueChange(currentTarget.value);
        }}
      />
    </Field>
  );
}

function dateFormats(language: string) {
  const base = {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: BUSINESS_TZ,
  } as const;
  return {
    full: new Intl.DateTimeFormat(language, { ...base, dateStyle: "full" }),
    selection: new Intl.DateTimeFormat(language, {
      ...base,
      day: "numeric",
      month: "short",
      year: "numeric",
    }),
    month: new Intl.DateTimeFormat(language, {
      ...base,
      month: "long",
      year: "numeric",
    }),
    weekday: new Intl.DateTimeFormat(language, { ...base, weekday: "short" }),
    day: new Intl.DateTimeFormat(language, { ...base, day: "numeric" }),
  };
}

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
  holidays = noHolidayDates,
  locale,
  disabled = false,
  compact = false,
  labels,
}: DatePickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const holidaySet = useMemo(() => new Set(holidays), [holidays]);
  const quickDates = useMemo(
    () => calendarQuickDates(today, holidays),
    [today, holidays],
  );
  const todayDate = useMemo(() => dateForCalendar(today), [today]);
  const selected = useMemo(() => {
    if (value === undefined) return;
    addWorkingDays(value, 0, holidaySet);
    return dateForCalendar(value);
  }, [holidaySet, value]);
  const [month, setMonth] = useState<Date>(() => selected ?? todayDate);
  const language = locale === "ar" ? "ar-BH" : "en-GB";
  const formats = useMemo(() => dateFormats(language), [language]);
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
    setOpen(false);
  }

  return (
    <div className={compact ? styles.compact : styles.field}>
      <span
        id={`${id}-label`}
        className={compact ? styles.compactLabel : styles.label}
      >
        {label}
      </span>
      <Popover.Root
        open={open && !disabled}
        onOpenChange={(next) => {
          if (next) setMonth(selected ?? todayDate);
          setOpen(next);
        }}
      >
        <Popover.Trigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={disabled}
            className={styles.trigger}
            aria-labelledby={
              compact && !selected ? `${id}-label` : `${id}-label ${id}-value`
            }
            aria-describedby={warning ? `${id}-warning` : undefined}
          >
            <CalendarDays size={20} strokeWidth={1.75} aria-hidden="true" />
            <span id={`${id}-value`}>
              {selected
                ? formats.selection.format(selected)
                : compact
                  ? label
                  : labels.pick}
            </span>
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className={styles.content}
            align="start"
            sideOffset={8}
            collisionPadding={16}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-legend`}
            dir={locale === "ar" ? "rtl" : "ltr"}
            lang={locale}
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
            <CalendarLoadBoundary
              fallback={
                <NativeDatePicker value={value} onValueChange={choose} />
              }
            >
              <Suspense fallback={<CalendarLoading />}>
                <DatePickerCalendar
                  mode="single"
                  required
                  autoFocus
                  today={todayDate}
                  selected={selected}
                  month={month}
                  onMonthChange={setMonth}
                  onSelect={(date) => choose(todayInBusinessTz(date))}
                  language={locale}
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
                        formats.full.format(date),
                        modifiers.today ? labels.today : undefined,
                        modifiers.holiday ? labels.holiday : undefined,
                        modifiers.nonWorking ? labels.nonWorking : undefined,
                      ]
                        .filter(Boolean)
                        .join(" · "),
                  }}
                  formatters={{
                    formatCaption: (date) => formats.month.format(date),
                    formatDay: (date) => formats.day.format(date),
                    formatWeekdayName: (date) => formats.weekday.format(date),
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
              </Suspense>
            </CalendarLoadBoundary>
            <div id={`${id}-legend`} className={styles.legend}>
              <span className={styles.holidayLegend}>{labels.holiday}</span>
              <span className={styles.nonWorkingLegend}>
                {labels.nonWorking}
              </span>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {warning && (
        <span id={`${id}-warning`} className={styles.warning} role="status">
          {warning}
        </span>
      )}
    </div>
  );
}
