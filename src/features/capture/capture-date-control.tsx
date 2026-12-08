"use client";

import { CalendarDays, Ellipsis } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  Field,
  fieldDescriptionId,
  Input,
} from "../../components/ui/basic-controls";
import { calendarDateToStorage, calendarWeekday } from "../../lib/time";
import styles from "./capture-date-control.module.css";

interface CaptureDueDateProps {
  value?: string;
  today?: string;
  holidays?: readonly string[];
  onValueChange(date: string): void;
  iconOnly?: boolean;
}

type CalendarPicker =
  typeof import("../../components/ui/date-picker").DatePicker;
type Popup =
  | { kind: "closed" | "loading" | "native" }
  | { kind: "calendar"; picker: CalendarPicker };

function focusNativeDate(field: HTMLInputElement | null) {
  field?.focus({ preventScroll: true });
}

export const CaptureDueDate = memo(function CaptureDueDate({
  value,
  today,
  holidays,
  onValueChange,
  iconOnly = false,
}: CaptureDueDateProps) {
  const t = useTranslations("Ui.date");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const control = useRef<HTMLDivElement>(null);
  const loadAttempt = useRef(0);
  const [popup, setPopup] = useState<Popup>({ kind: "closed" });
  const selected = useMemo(
    () =>
      value
        ? new Intl.DateTimeFormat(locale === "ar" ? "ar-BH" : "en-GB", {
            calendar: "gregory",
            numberingSystem: "latn",
            timeZone: "UTC",
            day: "numeric",
            month: "short",
            year: "numeric",
          }).format(calendarDateToStorage(value))
        : undefined,
    [locale, value],
  );
  const label = t("label");
  const name = selected ? `${label} ${selected}` : label;
  const warning = value
    ? holidays?.includes(value)
      ? t("holiday")
      : calendarWeekday(value) >= 5
        ? t("nonWorking")
        : undefined
    : undefined;
  const close = useCallback(() => {
    loadAttempt.current++;
    setPopup({ kind: "closed" });
  }, []);
  const loading = popup.kind === "loading";
  const Calendar = popup.kind === "calendar" ? popup.picker : null;
  const native = popup.kind === "native";
  const expanded = Boolean(today && (Calendar || native));
  const contentId = `${id}-popup`;

  useEffect(() => {
    if (!loading) return;
    const cancelOutside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !control.current?.contains(event.target)
      )
        close();
    };
    document.addEventListener("pointerdown", cancelOutside, true);
    return () =>
      document.removeEventListener("pointerdown", cancelOutside, true);
  }, [close, loading]);
  const Icon = loading ? Ellipsis : CalendarDays;

  async function activate() {
    if (popup.kind !== "closed") {
      close();
      return;
    }
    button.current?.focus({ preventScroll: true });
    const attempt = ++loadAttempt.current;
    setPopup({ kind: "loading" });
    try {
      const { DatePicker } = await import("../../components/ui/date-picker");
      if (attempt === loadAttempt.current)
        setPopup({ kind: "calendar", picker: DatePicker });
    } catch {
      if (attempt === loadAttempt.current) setPopup({ kind: "native" });
    }
  }

  return (
    <div
      ref={control}
      className={styles.control}
      data-handles-escape={loading || native || undefined}
      onKeyDown={(event) => {
        if (event.key === "Tab" && loading) close();
        if (event.key !== "Escape" || (!loading && !native)) return;
        event.preventDefault();
        event.stopPropagation();
        close();
        button.current?.focus({ preventScroll: true });
      }}
    >
      <Button
        ref={button}
        type="button"
        size="md"
        className={iconOnly ? styles.iconOnly : undefined}
        disabled={!today}
        aria-label={name}
        title={warning ? `${name} · ${warning}` : name}
        aria-haspopup="dialog"
        aria-expanded={expanded}
        aria-controls={expanded ? contentId : undefined}
        aria-describedby={warning ? `${id}-warning` : undefined}
        onClick={() => void activate()}
      >
        <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
        {!iconOnly && (selected ?? label)}
      </Button>
      {loading && (
        <span className={styles.status} role="status">
          {t("calendarLoading")}
        </span>
      )}
      {warning && (
        <span id={`${id}-warning`} className={styles.status} role="status">
          {warning}
        </span>
      )}
      {today && Calendar && (
        <Calendar
          label={label}
          locale={locale}
          today={today}
          value={value}
          holidays={holidays}
          onValueChange={onValueChange}
          anchor={{ button, close, contentId }}
          labels={{
            today: t("today"),
            tomorrow: t("tomorrow"),
            thursday: t("thursday"),
            nextWeek: t("nextWeek"),
            pick: t("pick"),
            nonWorking: t("nonWorking"),
            holiday: t("holiday"),
            previousMonth: t("previousMonth"),
            nextMonth: t("nextMonth"),
          }}
        />
      )}
      {today && native && (
        <div
          id={contentId}
          role="dialog"
          aria-label={label}
          className={styles.native}
        >
          <Field
            id={`${id}-native`}
            label={t("pick")}
            helper={t("calendarFallback")}
          >
            <Input
              type="date"
              ref={focusNativeDate}
              id={`${id}-native`}
              aria-describedby={fieldDescriptionId(`${id}-native`)}
              min="0001-01-01"
              max="9999-12-31"
              defaultValue={value}
              onChange={({ currentTarget }) => {
                if (!currentTarget.value || !currentTarget.validity.valid)
                  return;
                onValueChange(currentTarget.value);
                close();
                button.current?.focus({ preventScroll: true });
              }}
            />
          </Field>
        </div>
      )}
    </div>
  );
});
