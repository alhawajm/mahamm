"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { Card, Skeleton } from "../../components/ui/content";
import {
  Button,
  Field,
  Input,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import {
  adminHolidayInputSchema,
  adminHolidayNameLimit,
  adminHolidaysSchema,
  type AdminHoliday,
  type AdminHolidays,
} from "../../lib/admin-holidays";
import { adminSettingsActorHeader } from "../../lib/admin-settings";
import { captureContextKey } from "../../lib/capture-context-key";
import { dayPlanKey } from "../../lib/day-plan-key";
import { myDayKey } from "../../lib/my-day-key";
import { overviewAttentionKey } from "../../lib/overview-attention-key";
import { BUSINESS_TZ, calendarDateToStorage } from "../../lib/time";
import { weeklyReviewKey } from "../../lib/weekly-review-key";
import { useCaptureControls } from "../capture/provider";
import styles from "./department-settings.module.css";
import shell from "./settings.module.css";

const endpoint = "/api/admin/settings/holidays";
type Editor = { previous: AdminHoliday | null };
type FieldName = keyof AdminHoliday;
type Command =
  | { kind: "save"; previous: AdminHoliday | null; holiday: AdminHoliday }
  | { kind: "remove"; previous: AdminHoliday };
type Problem = "access" | "conflict" | "saveError";

class HolidayError extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

async function holidaysRequest(
  actorId: string,
  command?: Command,
  signal?: AbortSignal,
) {
  const method = !command
    ? "GET"
    : command.kind === "remove"
      ? "DELETE"
      : command.previous
        ? "PATCH"
        : "POST";
  const body = !command
    ? undefined
    : command.kind === "remove"
      ? command.previous
      : command.previous
        ? { previous: command.previous, updated: command.holiday }
        : command.holiday;
  const response = await fetch(endpoint, {
    method,
    signal,
    cache: "no-store",
    headers: {
      [adminSettingsActorHeader]: actorId,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  if ([401, 403].includes(response.status)) throw new HolidayError("access");
  if (response.status === 409) throw new HolidayError("conflict");
  if (!response.ok) throw new HolidayError("saveError");
  return adminHolidaysSchema.parse(await response.json());
}

function HolidayEditor({
  previous,
  online,
  busy,
  problem,
  displayName,
  displayDate,
  close,
  restoreFocus,
  submit,
  clearProblem,
}: {
  previous: AdminHoliday | null;
  online: boolean;
  busy: boolean;
  problem: Problem | null;
  displayName: string;
  displayDate: string;
  close: () => void;
  restoreFocus: (event: Event) => void;
  submit: (command: Command) => void;
  clearProblem: () => void;
}) {
  const t = useTranslations("AdminHolidays");
  const locale = useLocale();
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const [confirming, confirm] = useState(false);
  const [draft, setDraft] = useState<AdminHoliday>(
    previous ?? { date: "", nameEn: "", nameAr: "" },
  );
  const [invalid, setInvalid] = useState<FieldName[]>([]);
  const fieldOrder: FieldName[] =
    locale === "ar"
      ? ["date", "nameAr", "nameEn"]
      : ["date", "nameEn", "nameAr"];

  useEffect(() => {
    if (confirming) keep.current?.focus();
  }, [confirming]);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || busy) return;
    const parsed = adminHolidayInputSchema.safeParse(draft);
    if (!parsed.success) {
      const missing = fieldOrder.filter((name) =>
        parsed.error.issues.some(({ path }) => path[0] === name),
      );
      setInvalid(missing);
      document.getElementById(`${id}-${missing[0]}`)?.focus();
      return;
    }
    setInvalid([]);
    submit({ kind: "save", previous, holiday: parsed.data });
  }

  const feedback = !online ? (
    <p className={shell.offline} role="status">
      {t("offline")}
    </p>
  ) : problem ? (
    <p className={shell.error} role="alert">
      {t(problem)}
    </p>
  ) : null;

  return (
    <Sheet
      open
      trigger={null}
      title={t(confirming ? "removeTitle" : previous ? "editTitle" : "add")}
      description={
        confirming
          ? t.rich("confirmRemove", {
              name: () => <bdi dir="auto">{displayName}</bdi>,
              date: displayDate,
            })
          : t("formDescription")
      }
      closeLabel={t("close")}
      initialFocusRef={first}
      onCloseAutoFocus={restoreFocus}
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      {confirming && previous ? (
        <div className={styles.form} aria-busy={busy}>
          {feedback}
          <div className={shell.actions}>
            <Button
              ref={keep}
              variant="secondary"
              disabled={busy}
              onClick={() => {
                confirm(false);
                clearProblem();
                requestAnimationFrame(() => remove.current?.focus());
              }}
            >
              {t("keep")}
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={!online}
              onClick={() => submit({ kind: "remove", previous })}
            >
              {t("remove")}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className={styles.form}
          onSubmit={save}
          noValidate
          aria-busy={busy}
        >
          {fieldOrder.map((name) => {
            const fieldId = `${id}-${name}`;
            const hasError = invalid.includes(name);
            return (
              <Field
                key={name}
                id={fieldId}
                label={t(name)}
                error={
                  hasError
                    ? t(name === "date" ? "invalidDate" : "invalidName")
                    : undefined
                }
              >
                <Input
                  ref={name === "date" ? first : undefined}
                  id={fieldId}
                  type={name === "date" ? "date" : "text"}
                  lang={
                    name === "date" ? locale : name === "nameAr" ? "ar" : "en"
                  }
                  dir={name === "date" ? undefined : "auto"}
                  value={draft[name]}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setDraft((current) => ({ ...current, [name]: value }));
                    setInvalid((current) =>
                      current.filter((field) => field !== name),
                    );
                    clearProblem();
                  }}
                  required
                  maxLength={
                    name === "date" ? undefined : adminHolidayNameLimit
                  }
                  invalid={hasError}
                  aria-describedby={
                    hasError ? fieldDescriptionId(fieldId) : undefined
                  }
                  disabled={busy}
                />
              </Field>
            );
          })}
          {feedback}
          <div className={shell.actions}>
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              disabled={!online}
            >
              {t("save")}
            </Button>
            {previous && (
              <Button
                ref={remove}
                variant="ghost"
                disabled={busy || !online}
                onClick={() => {
                  clearProblem();
                  confirm(true);
                }}
              >
                {t("remove")}
              </Button>
            )}
          </div>
        </form>
      )}
    </Sheet>
  );
}

export function HolidaySettingsScreen({
  actorId,
  initial,
}: {
  actorId: string;
  initial?: AdminHolidays;
}) {
  const t = useTranslations("AdminHolidays");
  const locale = useLocale();
  const { online } = useCaptureControls();
  const client = useQueryClient();
  const key = ["admin-holidays", actorId] as const;
  const [editor, setEditor] = useState<Editor | null>(null);
  const [result, setResult] = useState<"saved" | "removed">();
  const opener = useRef<HTMLButtonElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const calendar = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => holidaysRequest(actorId, undefined, signal),
    initialData: initial,
    enabled: online,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const write = useMutation({
    networkMode: "always",
    mutationFn: (command: Command) => holidaysRequest(actorId, command),
    onMutate: () => client.cancelQueries({ queryKey: key }),
    onSuccess: (updated, command) => {
      client.setQueryData(key, updated);
      setEditor(null);
      setResult(command.kind === "remove" ? "removed" : "saved");
      for (const queryKey of [
        captureContextKey(actorId),
        dayPlanKey(actorId),
        myDayKey(actorId),
        overviewAttentionKey(actorId),
        weeklyReviewKey(actorId),
      ])
        void client.invalidateQueries({ queryKey });
    },
    onError: (error) => {
      if (
        error instanceof HolidayError &&
        ["conflict", "access"].includes(error.problem)
      )
        void calendar.refetch();
    },
  });
  const primary = locale === "ar" ? "nameAr" : "nameEn";
  const secondary = primary === "nameAr" ? "nameEn" : "nameAr";
  const formatter = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: BUSINESS_TZ,
    calendar: "gregory",
    numberingSystem: "latn",
  });
  const displayDate = (date: string) =>
    formatter.format(calendarDateToStorage(date));
  const data = calendar.isError ? undefined : calendar.data;
  const loadProblem =
    calendar.error instanceof HolidayError &&
    calendar.error.problem === "access"
      ? "access"
      : "loadError";
  const canRetry = loadProblem === "loadError" && online;

  function open(button: HTMLButtonElement, previous: AdminHoliday | null) {
    opener.current = button;
    setResult(undefined);
    write.reset();
    setEditor({ previous });
  }

  return (
    <div className={shell.screen}>
      <Link href="/settings/admin" className={styles.back}>
        <DirectionalIcon name="arrow-left" size={18} />
        {t("back")}
      </Link>
      <header className={styles.heading}>
        <h1>{t("title")}</h1>
        <Button
          ref={add}
          variant="primary"
          disabled={!online || !data}
          onClick={(event) => open(event.currentTarget, null)}
        >
          {t("add")}
        </Button>
      </header>
      {!online && !editor && (
        <p className={shell.offline} role="status">
          {t("offline")}
        </p>
      )}
      <Card className={shell.card}>
        {calendar.isError ? (
          <div className={styles.form}>
            <p className={shell.error} role="alert">
              {t(loadProblem)}
            </p>
            {canRetry && (
              <Button
                variant="secondary"
                onClick={() => void calendar.refetch()}
              >
                {t("retry")}
              </Button>
            )}
          </div>
        ) : !data ? (
          online && <Skeleton kind="row" label={t("loading")} />
        ) : data.holidays.length === 0 ? (
          <p className={shell.hint}>{t("empty")}</p>
        ) : (
          <ul className={styles.list} role="list">
            {data.holidays.map((holiday) => (
              <li key={holiday.date}>
                <button
                  type="button"
                  className={styles.row}
                  disabled={!online}
                  onClick={(event) => open(event.currentTarget, holiday)}
                >
                  <span className={styles.names}>
                    <span className="sr-only">{t("editPrefix")} </span>
                    <bdi dir="auto">{holiday[primary]}</bdi>{" "}
                    <bdi dir="auto" className={shell.hint}>
                      {holiday[secondary]}
                    </bdi>{" "}
                    <time dateTime={holiday.date} className={shell.hint}>
                      {displayDate(holiday.date)}
                    </time>
                  </span>
                  <DirectionalIcon name="chevron-right" size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div role="status" className={shell.hint}>
        {result ? t(result) : ""}
      </div>
      {editor && (
        <HolidayEditor
          previous={editor.previous}
          displayName={editor.previous?.[primary] ?? ""}
          displayDate={editor.previous ? displayDate(editor.previous.date) : ""}
          online={online}
          busy={write.isPending}
          problem={
            write.isError
              ? write.error instanceof HolidayError
                ? write.error.problem
                : "saveError"
              : null
          }
          close={() => setEditor(null)}
          clearProblem={() => {
            if (write.isError) write.reset();
          }}
          restoreFocus={(event) => {
            const target = opener.current?.isConnected
              ? opener.current
              : add.current;
            if (!target) return;
            event.preventDefault();
            target.focus({ preventScroll: true });
          }}
          submit={write.mutate}
        />
      )}
    </div>
  );
}
