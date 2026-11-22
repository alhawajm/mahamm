"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  Button,
  Field,
  Input,
  Select,
  Textarea,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet } from "../../components/ui/overlays";
import type { TaskDetailDto } from "../../lib/task-detail";
import { taskUpdateInputSchema, type TaskUpdateInput } from "../../lib/tasks";
import type { ActionProblem } from "../my-day/task-dialogs";
import { personName } from "../my-day/task-row";
import styles from "./task-detail-view.module.css";

export type SaveTaskPatch = (
  patch: TaskUpdateInput,
) => Promise<ActionProblem | undefined>;

export function ActionFeedback({
  problem,
  online,
}: {
  problem?: ActionProblem;
  online: boolean;
}) {
  const t = useTranslations("MyDay");
  if (problem && online)
    return (
      <p className={styles.problem} role="alert">
        {t(problem)}
      </p>
    );
  return null;
}

function FormActions({
  disabled,
  busy,
  onClose,
  submit,
  danger = false,
}: {
  disabled: boolean;
  busy: boolean;
  onClose(): void;
  submit?: string;
  danger?: boolean;
}) {
  const t = useTranslations("TaskDetail");
  return (
    <div className={styles.formActions}>
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={onClose}
      >
        {t("cancel")}
      </Button>
      <Button
        type="submit"
        variant={danger ? "danger" : "primary"}
        disabled={disabled}
      >
        {submit ?? t("save")}
      </Button>
    </div>
  );
}

export function DetailTextEditor({
  field,
  value,
  online,
  busy,
  onPatch,
  onClose,
}: {
  field: "title" | "description";
  value: string;
  online: boolean;
  busy: boolean;
  onPatch: SaveTaskPatch;
  onClose(): void;
}) {
  const t = useTranslations("TaskDetail");
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const submitting = useRef(false);
  const [draft, setDraft] = useState(value);
  const [original] = useState(value);
  const [problem, setProblem] = useState<ActionProblem>();
  const multiline = field === "description";
  const patch = multiline
    ? { description: draft.trim() ? draft : null }
    : { title: draft.trim() };
  const canSave =
    online &&
    !busy &&
    draft !== original &&
    (multiline || Boolean(draft.trim()));
  useEffect(
    () => (input.current ?? text.current)?.focus({ preventScroll: true }),
    [],
  );

  function applyMarkdown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.nativeEvent.isComposing ||
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey ||
      (event.code !== "KeyB" && event.code !== "KeyI")
    )
      return;
    event.preventDefault();
    const target = event.currentTarget;
    const { selectionStart: start, selectionEnd: end } = target;
    const delimiter = event.code === "KeyB" ? "**" : "*";
    setDraft(
      draft.slice(0, start) +
        delimiter +
        draft.slice(start, end) +
        delimiter +
        draft.slice(end),
    );
    requestAnimationFrame(() => {
      target.setSelectionRange(
        start + delimiter.length,
        end + delimiter.length,
      );
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || submitting.current) return;
    submitting.current = true;
    setProblem(undefined);
    try {
      const failure = await onPatch(patch);
      if (failure) setProblem(failure);
      else onClose();
    } finally {
      submitting.current = false;
    }
  }

  return (
    <form className={styles.form} onSubmit={save}>
      <Field
        id={id}
        label={t(field)}
        helper={multiline ? t("descriptionHint") : undefined}
      >
        {multiline ? (
          <Textarea
            ref={text}
            id={id}
            dir="auto"
            aria-describedby={fieldDescriptionId(id)}
            aria-keyshortcuts="Control+B Control+I Meta+B Meta+I"
            disabled={busy}
            rows={5}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={applyMarkdown}
          />
        ) : (
          <Input
            ref={input}
            id={id}
            dir="auto"
            disabled={busy}
            required
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        )}
      </Field>
      <ActionFeedback problem={problem} online={online} />
      <FormActions disabled={!canSave} busy={busy} onClose={onClose} />
    </form>
  );
}

const noProject = "__none__";
const priorities = ["NORMAL", "HIGH", "URGENT"] as const;

export function DetailPropertiesSheet({
  detail,
  online,
  busy,
  onPatch,
  onClose,
}: {
  detail: TaskDetailDto;
  online: boolean;
  busy: boolean;
  onPatch: SaveTaskPatch;
  onClose(): void;
}) {
  const t = useTranslations("TaskDetail");
  const common = useTranslations("MyDay");
  const ui = useTranslations("Ui");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const id = useId();
  const { task, permissions } = detail;
  const [original] = useState(task);
  const [ownerId, setOwner] = useState(task.ownerId);
  const [requesterId, setRequester] = useState(task.requesterId);
  const [project, setProject] = useState(task.projectId ?? noProject);
  const [priority, setPriority] = useState<string>(task.priority);
  const [dueDate, setDate] = useState(task.dueDate ?? undefined);
  const [dueTime, setTime] = useState(task.dueTime ?? "");
  const [problem, setProblem] = useState<ActionProblem>();
  const submitting = useRef(false);

  const unavailable = !online || busy;
  const owners = detail.people.some((person) => person.id === detail.owner.id)
    ? detail.people
    : [...detail.people, detail.owner];
  const requesters = detail.people.some(
    (person) => person.id === detail.requester.id,
  )
    ? detail.people
    : [...detail.people, detail.requester];
  const projects =
    detail.project &&
    !detail.projects.some((entry) => entry.id === detail.project?.id)
      ? [...detail.projects, detail.project]
      : detail.projects;
  const projectId = project === noProject ? null : project;
  const proposed = taskUpdateInputSchema.safeParse({
    ...(permissions.changeOwner && ownerId !== original.ownerId
      ? { ownerId }
      : {}),
    ...(permissions.edit && requesterId !== original.requesterId
      ? { requesterId }
      : {}),
    ...(permissions.edit && projectId !== original.projectId
      ? { projectId }
      : {}),
    ...(permissions.edit && priority !== original.priority ? { priority } : {}),
    ...(permissions.edit && dueDate !== (original.dueDate ?? undefined)
      ? { dueDate: dueDate ?? null }
      : {}),
    ...(permissions.edit && (dueTime || null) !== original.dueTime
      ? { dueTime: dueTime || null }
      : {}),
  });
  const canSave = proposed.success && !unavailable;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || submitting.current || !proposed.success) return;
    submitting.current = true;
    setProblem(undefined);
    try {
      const failure = await onPatch(proposed.data);
      if (failure) setProblem(failure);
      else onClose();
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Sheet
      trigger={null}
      title={t("editProperties")}
      description={t("propertyPrompt")}
      closeLabel={ui("close")}
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) onClose();
      }}
    >
      <form className={styles.form} onSubmit={save}>
        <div className={styles.propertyFields}>
          {permissions.changeOwner && (
            <Field id={`${id}-owner`} label={t("owner")}>
              <Select
                id={`${id}-owner`}
                disabled={unavailable}
                value={ownerId}
                onValueChange={setOwner}
                options={owners.map((person) => ({
                  value: person.id,
                  label: personName(person, locale),
                  disabled: !person.active,
                }))}
              />
            </Field>
          )}
          {permissions.edit && (
            <>
              <Field id={`${id}-requester`} label={t("requester")}>
                <Select
                  id={`${id}-requester`}
                  value={requesterId}
                  disabled={unavailable}
                  onValueChange={setRequester}
                  options={requesters.map((person) => ({
                    value: person.id,
                    label: personName(person, locale),
                    disabled: !person.active,
                  }))}
                />
              </Field>
              <Field id={`${id}-project`} label={t("project")}>
                <Select
                  id={`${id}-project`}
                  value={project}
                  disabled={unavailable}
                  onValueChange={setProject}
                  options={[
                    { value: noProject, label: t("noProject") },
                    ...projects.map((project) => ({
                      value: project.id,
                      label: project.name,
                      disabled: project.status === "ARCHIVED",
                    })),
                  ]}
                />
              </Field>
              <Field id={`${id}-priority`} label={t("priority")}>
                <Select
                  id={`${id}-priority`}
                  value={priority}
                  disabled={unavailable}
                  onValueChange={setPriority}
                  options={priorities.map((value) => ({
                    value,
                    label: t(`priorities.${value}`),
                  }))}
                />
              </Field>
              <DatePicker
                value={dueDate}
                onValueChange={setDate}
                label={t("dueDate")}
                today={detail.today}
                holidays={detail.holidays}
                locale={locale}
                disabled={unavailable}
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
              <Field id={`${id}-time`} label={t("dueTime")}>
                <Input
                  id={`${id}-time`}
                  type="time"
                  dir="ltr"
                  value={dueTime}
                  disabled={unavailable}
                  onChange={(event) => setTime(event.target.value)}
                />
              </Field>
            </>
          )}
        </div>
        {!online && (
          <p className={styles.problem} role="status">
            {common("offline")}
          </p>
        )}
        <ActionFeedback problem={problem} online={online} />
        <FormActions disabled={!canSave} busy={busy} onClose={onClose} />
      </form>
    </Sheet>
  );
}

export function DetailConfirmation({
  kind,
  isPrivate,
  online,
  busy,
  onSubmit,
  onClose,
}: {
  kind: "privacy" | "delete";
  isPrivate: boolean;
  online: boolean;
  busy: boolean;
  onSubmit(): Promise<ActionProblem | undefined>;
  onClose(): void;
}) {
  const t = useTranslations("TaskDetail");
  const common = useTranslations("MyDay");
  const ui = useTranslations("Ui");
  const submitting = useRef(false);
  const [problem, setProblem] = useState<ActionProblem>();
  const deleting = kind === "delete";
  const submit = t(
    deleting ? "delete" : isPrivate ? "makeShared" : "makePrivate",
  );
  const prompt = t(
    deleting ? "deletePrompt" : isPrivate ? "sharedPrompt" : "privatePrompt",
  );

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || busy || submitting.current) return;
    submitting.current = true;
    setProblem(undefined);
    try {
      const failure = await onSubmit();
      if (failure) setProblem(failure);
      else onClose();
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Sheet
      trigger={null}
      title={submit}
      description={prompt}
      closeLabel={ui("close")}
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) onClose();
      }}
    >
      <form className={styles.form} onSubmit={confirm}>
        {!online && (
          <p className={styles.problem} role="status">
            {common("offline")}
          </p>
        )}
        <ActionFeedback problem={problem} online={online} />
        <FormActions
          disabled={!online || busy}
          busy={busy}
          onClose={onClose}
          submit={submit}
          danger={deleting}
        />
      </form>
    </Sheet>
  );
}
