"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState, type FormEvent } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { Card } from "../../components/ui/content";
import {
  Button,
  Field,
  fieldDescriptionId,
  Input,
  Textarea,
} from "../../components/ui/controls";
import { Sheet, useToast } from "../../components/ui/overlays";
import { eventTemplateItemLimit } from "../../lib/event-plan";
import {
  eventTemplateActorHeader,
  eventTemplateDescriptionLimit,
  eventTemplateFitsRequest,
  eventTemplateNameLimit,
  eventTemplateOffsetLimit,
  eventTemplateSaveSchema,
  eventTemplateTitleLimit,
  eventTemplateWriteResultSchema,
  type EventTemplateEditorEntry,
  type EventTemplateInput,
} from "../../lib/event-templates";
import { useCaptureControls } from "../capture/provider";
import styles from "./event-templates-screen.module.css";
import settings from "./settings.module.css";

type Row = {
  key: string;
  id?: string;
  title: string;
  offset: string;
  checklist: string;
};
type Editor = EventTemplateEditorEntry | "new";

class TemplateRequestError extends Error {
  constructor(readonly status: number) {
    super("Event template request failed.");
  }
}

async function requestTemplate(
  actorId: string,
  path: string,
  method: "GET" | "POST" | "PATCH",
  body?: unknown,
) {
  const response = await fetch(path, {
    method,
    headers: {
      [eventTemplateActorHeader]: actorId,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) throw new TemplateRequestError(response.status);
  const entry = eventTemplateWriteResultSchema.parse(await response.json());
  if (entry.actorId !== actorId) throw new TemplateRequestError(403);
  return entry;
}

function TemplateForm({
  entry,
  online,
  busy,
  onSave,
}: {
  entry?: EventTemplateEditorEntry;
  online: boolean;
  busy: boolean;
  onSave: (input: EventTemplateInput) => void;
}) {
  const t = useTranslations("EventTemplates");
  const format = useFormatter();
  const fieldId = useId();
  const [nameEn, setNameEn] = useState(entry?.template.nameEn ?? "");
  const [nameAr, setNameAr] = useState(entry?.template.nameAr ?? "");
  const [description, setDescription] = useState(
    entry?.template.description ?? "",
  );
  const [rows, setRows] = useState<Row[]>(
    () =>
      entry?.template.items.map((item) => ({
        key: item.id,
        id: item.id,
        title: item.title,
        offset: String(item.offsetDays),
        checklist: item.checklist.join("\n"),
      })) ?? [{ key: "first", title: "", offset: "0", checklist: "" }],
  );
  const [focus, setFocus] = useState<string | null>(null);
  const [formError, setFormError] = useState<"tooLong" | "invalid" | null>(
    null,
  );

  useEffect(() => {
    if (focus) document.getElementById(`${fieldId}-${focus}-title`)?.focus();
  }, [fieldId, focus]);

  function changeRow(key: string, change: Partial<Row>) {
    setRows((previous) =>
      previous.map((row) => (row.key === key ? { ...row, ...change } : row)),
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || busy) return;
    const draft = {
      nameEn: nameEn.trim(),
      nameAr: nameAr.trim(),
      description: description.trim() || null,
      items: rows.map(({ id, title, offset, checklist }) => ({
        id,
        title: title.trim(),
        offsetDays: offset ? Number(offset) : NaN,
        checklist: checklist
          .split(/\r?\n/u)
          .map((line) => line.trim())
          .filter(Boolean),
      })),
    };
    if (
      !eventTemplateFitsRequest(
        entry ? { ...draft, revision: entry.revision } : draft,
      )
    ) {
      setFormError("tooLong");
      return;
    }
    const input = eventTemplateSaveSchema.safeParse(draft);
    setFormError(input.success ? null : "invalid");
    if (input.success) onSave(input.data);
  }

  return (
    <form className={styles.form} onSubmit={submit} aria-busy={busy} noValidate>
      <fieldset className={styles.fields} disabled={busy}>
        <legend className="sr-only">{t("details")}</legend>
        <div className={styles.names}>
          <Field id={`${fieldId}-en`} label={t("nameEn")}>
            <Input
              id={`${fieldId}-en`}
              value={nameEn}
              onChange={(event) => setNameEn(event.target.value)}
              maxLength={eventTemplateNameLimit}
              required
            />
          </Field>
          <Field id={`${fieldId}-ar`} label={t("nameAr")}>
            <Input
              id={`${fieldId}-ar`}
              value={nameAr}
              onChange={(event) => setNameAr(event.target.value)}
              maxLength={eventTemplateNameLimit}
              required
            />
          </Field>
        </div>
        <Field id={`${fieldId}-description`} label={t("description")}>
          <Textarea
            id={`${fieldId}-description`}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={eventTemplateDescriptionLimit}
            rows={2}
          />
        </Field>
      </fieldset>
      <fieldset className={styles.fields} disabled={busy}>
        <legend>{t("tasks")}</legend>
        <div className={styles.rows}>
          {rows.map((row) => {
            const key = `${fieldId}-${row.key}`;
            const days = Number(row.offset);
            const count = Math.abs(days);
            const when =
              days === 0
                ? t("eventDay")
                : t(days < 0 ? "before" : "after", {
                    count,
                    number: format.number(count, { numberingSystem: "latn" }),
                  });
            return (
              <details
                key={row.key}
                className={styles.row}
                name={fieldId}
                open={
                  row.key === focus || (!entry && row.key === "first")
                    ? true
                    : undefined
                }
              >
                <summary>
                  <bdi dir="auto">{row.title.trim() || t("newTask")}</bdi>
                  {row.offset && <span>{when}</span>}
                </summary>
                <div className={styles.rowFields}>
                  <Field id={`${key}-title`} label={t("taskTitle")}>
                    <Input
                      id={`${key}-title`}
                      value={row.title}
                      onChange={(event) =>
                        changeRow(row.key, { title: event.target.value })
                      }
                      maxLength={eventTemplateTitleLimit}
                    />
                  </Field>
                  <Field
                    id={`${key}-offset`}
                    label={t("offset")}
                    helper={t("offsetHint")}
                  >
                    <Input
                      id={`${key}-offset`}
                      aria-describedby={fieldDescriptionId(`${key}-offset`)}
                      type="number"
                      dir="ltr"
                      value={row.offset}
                      onChange={(event) =>
                        changeRow(row.key, { offset: event.target.value })
                      }
                      min={-eventTemplateOffsetLimit}
                      max={eventTemplateOffsetLimit}
                    />
                  </Field>
                  <Field
                    id={`${key}-checklist`}
                    label={t("checklist")}
                    helper={t("checklistHint")}
                  >
                    <Textarea
                      id={`${key}-checklist`}
                      aria-describedby={fieldDescriptionId(`${key}-checklist`)}
                      value={row.checklist}
                      onChange={(event) =>
                        changeRow(row.key, { checklist: event.target.value })
                      }
                      rows={2}
                    />
                  </Field>
                  {rows.length > 1 && (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        setRows((previous) =>
                          previous.filter(({ key }) => key !== row.key),
                        )
                      }
                    >
                      {t("removeTask")}
                    </Button>
                  )}
                </div>
              </details>
            );
          })}
        </div>
        {rows.length < eventTemplateItemLimit && (
          <Button
            className={styles.fit}
            onClick={() => {
              const key = crypto.randomUUID();
              setRows((current) => [
                ...current,
                { key, title: "", offset: "0", checklist: "" },
              ]);
              setFocus(key);
            }}
          >
            {t("addTask")}
          </Button>
        )}
      </fieldset>
      {formError && (
        <p className={settings.error} role="alert">
          {t(formError)}
        </p>
      )}
      <Button
        className={styles.fit}
        type="submit"
        variant="primary"
        disabled={!online}
        loading={busy}
      >
        {t("save")}
      </Button>
    </form>
  );
}

export function EventTemplatesScreen({
  actorId,
  initial,
}: {
  actorId: string;
  initial: EventTemplateEditorEntry[];
}) {
  const t = useTranslations("EventTemplates");
  const locale = useLocale();
  const format = useFormatter();
  const toast = useToast();
  const { online } = useCaptureControls();
  const [entries, setEntries] = useState(initial);
  const [editor, setEditor] = useState<Editor | null>(null);
  const entry = editor && editor !== "new" ? editor : undefined;
  const path = entry
    ? `/api/event-templates/${encodeURIComponent(entry.template.id)}`
    : "/api/event-templates";
  function store(saved: EventTemplateEditorEntry) {
    setEntries((previous) =>
      previous.some(({ template }) => template.id === saved.template.id)
        ? previous.map((item) =>
            item.template.id === saved.template.id ? saved : item,
          )
        : [...previous, saved],
    );
  }
  const save = useMutation({
    mutationFn: (input: EventTemplateInput) =>
      requestTemplate(
        actorId,
        path,
        entry ? "PATCH" : "POST",
        entry ? { ...input, revision: entry.revision } : input,
      ),
    onSuccess: (saved) => {
      store(saved);
      setEditor(null);
      toast({ message: t("saved") });
    },
  });
  const reload = useMutation({
    mutationFn: () => requestTemplate(actorId, path, "GET"),
    onSuccess: (saved) => {
      store(saved);
      setEditor(saved);
      save.reset();
    },
  });
  const conflict =
    save.error instanceof TemplateRequestError && save.error.status === 409;
  const busy = save.isPending || reload.isPending;
  function open(value: Editor) {
    save.reset();
    reload.reset();
    setEditor(value);
  }
  return (
    <div className={settings.screen} data-event-templates>
      <Link className={styles.back} href="/settings">
        <DirectionalIcon name="chevron-left" size={18} />
        {t("back")}
      </Link>
      <header className={styles.heading}>
        <h1>{t("title")}</h1>
        <Button variant="primary" onClick={() => open("new")}>
          {t("newTemplate")}
        </Button>
      </header>
      {!online && (
        <p className={settings.offline} role="status">
          {t("offline")}
        </p>
      )}
      <Card className={styles.catalog}>
        <ul>
          {entries.map((item) => {
            const { template } = item;
            return (
              <li key={template.id}>
                <Button
                  className={styles.template}
                  variant="ghost"
                  onClick={() => open(item)}
                >
                  <bdi dir="auto">
                    {locale === "ar" ? template.nameAr : template.nameEn}
                  </bdi>
                  <span>
                    {t("taskCount", {
                      count: template.items.length,
                      number: format.number(template.items.length, {
                        numberingSystem: "latn",
                      }),
                    })}
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      </Card>
      <Sheet
        trigger={null}
        open={editor !== null}
        onOpenChange={(value) => {
          if (!value && !busy) setEditor(null);
        }}
        title={t(entry ? "editTemplate" : "newTemplate")}
        description={t("editorDescription")}
        closeLabel={t("close")}
      >
        {editor && (
          <TemplateForm
            key={entry?.revision ?? "new"}
            entry={entry}
            online={online}
            busy={busy}
            onSave={save.mutate}
          />
        )}
        {save.isError && (
          <p className={settings.error} role="alert">
            {t(conflict ? "conflict" : "saveError")}
          </p>
        )}
        {conflict && entry && (
          <Button onClick={() => reload.mutate()} loading={reload.isPending}>
            {t("reload")}
          </Button>
        )}
        {reload.isError && (
          <p className={settings.error} role="alert">
            {t("reloadError")}
          </p>
        )}
      </Sheet>
    </div>
  );
}
