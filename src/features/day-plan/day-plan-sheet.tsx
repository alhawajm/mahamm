"use client";

import { CalendarDays, Check, Ellipsis, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import * as DropdownMenu from "radix-ui/dropdown-menu";
import { useDirection } from "radix-ui/direction";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { Skeleton } from "../../components/ui/content";
import {
  Button,
  Checkbox,
  Field,
  Select,
  Textarea,
} from "../../components/ui/controls";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet, useToast } from "../../components/ui/overlays";
import type { DayPlanContext, DayPlanInput } from "../../lib/day-plan";
import { deadlineInstant } from "../../lib/time";
import { InlinePlanCapture } from "../capture/composer";
import { useCapture } from "../capture/provider";
import { formatDate, personName } from "../my-day/task-row";
import {
  useDayPlan,
  useDayPlanWrite,
  type DayPlanDraft,
  type DayPlanProblem,
} from "./data";
import styles from "./day-plan-sheet.module.css";

type Task = DayPlanContext["overdue"][number];
type Suggestion = DayPlanContext["suggestions"][number];
type Decision = DayPlanInput["decisions"][number];
type Choice = Decision["action"];
type Editor = Exclude<Choice, "TODAY"> | "choice";
type Step = "overdue" | "today";
type PlanInput = Omit<DayPlanInput, "submissionId">;

interface Draft {
  context: DayPlanContext;
  decisions: Map<string, Decision>;
  selections: Map<string, string>;
  step: Step;
  editor: { taskId: string; kind: Editor } | null;
  problem?: DayPlanProblem;
}

function reconcile(draft: Draft, context: DayPlanContext): Draft {
  const overdue = new Map(context.overdue.map((task) => [task.id, task]));
  const suggestions = new Map(
    context.suggestions.map((task) => [task.id, task.updatedAt]),
  );
  const people = new Set(context.people.map((person) => person.id));
  people.delete(context.actorId);
  const now = new Date(context.now);
  const decisions = new Map(
    [...draft.decisions].filter(([id, choice]) => {
      const current = overdue.get(id);
      if (current?.updatedAt !== choice.updatedAt) return false;
      if (choice.action === "HAND_OVER")
        return current.canHandOver && people.has(choice.ownerId);
      if (choice.action === "NEW_DATE")
        return deadlineInstant(choice.dueDate, current.dueTime) >= now;
      return true;
    }),
  );
  const selections = new Map(
    [...draft.selections].filter(
      ([id, updatedAt]) => suggestions.get(id) === updatedAt,
    ),
  );
  const missing = decisions.size !== overdue.size;
  const changed =
    decisions.size !== draft.decisions.size ||
    selections.size !== draft.selections.size ||
    (draft.step === "today" && missing);
  const oldEditor =
    draft.editor &&
    draft.context.overdue.find(({ id }) => id === draft.editor?.taskId);
  const currentEditor = oldEditor && overdue.get(oldEditor.id);
  const editor =
    oldEditor &&
    currentEditor?.updatedAt === oldEditor.updatedAt &&
    (draft.editor?.kind !== "HAND_OVER" ||
      (currentEditor.canHandOver && people.size > 0))
      ? draft.editor
      : null;
  return {
    context,
    decisions,
    selections,
    step: overdue.size === 0 ? "today" : missing ? "overdue" : draft.step,
    editor,
    problem: changed ? "changed" : draft.problem,
  };
}

function DueDate({ date, time }: { date: string; time?: string | null }) {
  const locale = useLocale();
  return (
    <>
      <time dateTime={date}>
        {formatDate(date, locale, { dateStyle: "medium" })}
      </time>
      {time && (
        <>
          {" "}
          · <bdi>{time}</bdi>
        </>
      )}
    </>
  );
}

function StagedChoice({
  decision,
  context,
}: {
  decision: Decision;
  context: DayPlanContext;
}) {
  const t = useTranslations("DayPlan");
  const locale = useLocale();
  if (decision.action === "TODAY") return t("decision.TODAY");
  if (decision.action === "NEW_DATE") {
    return t.rich("decision.NEW_DATE", {
      date: () => <DueDate date={decision.dueDate} />,
    });
  }
  if (decision.action === "HAND_OVER") {
    const person = context.people.find(({ id }) => id === decision.ownerId);
    return person
      ? t.rich("decision.HAND_OVER", {
          name: () => <bdi dir="auto">{personName(person, locale)}</bdi>,
        })
      : t("choice.HAND_OVER");
  }
  return (
    <>
      {t("decision.DROP")} · <bdi dir="auto">{decision.reason}</bdi>
    </>
  );
}

function ChoiceEditor({
  kind,
  task,
  context,
  decision,
  busy,
  onStage,
  onCancel,
}: {
  kind: Exclude<Choice, "TODAY">;
  task: Task;
  context: DayPlanContext;
  decision?: Decision;
  busy: boolean;
  onStage(decision: Decision): void;
  onCancel(): void;
}) {
  const t = useTranslations("DayPlan");
  const ui = useTranslations("Ui");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const id = useId();
  const area = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState(
    decision?.action === "DROP" ? decision.reason : "",
  );
  const [invalidDate, setInvalidDate] = useState(false);
  const choosingDrop = kind === "DROP";
  const base = { taskId: task.id, updatedAt: task.updatedAt };
  useEffect(() => {
    area.current
      ?.querySelector<HTMLElement>("textarea, button")
      ?.focus({ preventScroll: true });
  }, []);

  return (
    <div className={styles.editor} ref={area}>
      {kind === "NEW_DATE" ? (
        <DatePicker
          label={t("choice.NEW_DATE")}
          value={decision?.action === "NEW_DATE" ? decision.dueDate : undefined}
          today={context.today}
          holidays={context.holidays}
          locale={locale}
          disabled={busy}
          onValueChange={(dueDate) => {
            if (
              deadlineInstant(dueDate, task.dueTime) < new Date(context.now)
            ) {
              setInvalidDate(true);
              return;
            }
            onStage({ ...base, action: kind, dueDate });
          }}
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
      ) : kind === "HAND_OVER" ? (
        <Field id={id} label={t("newOwner")}>
          <Select
            id={id}
            value={decision?.action === "HAND_OVER" ? decision.ownerId : ""}
            placeholder={t("choosePerson")}
            disabled={busy}
            options={context.people
              .filter(({ id }) => id !== context.actorId)
              .map((person) => ({
                value: person.id,
                label: personName(person, locale),
              }))}
            onValueChange={(ownerId) =>
              onStage({ ...base, action: kind, ownerId })
            }
          />
        </Field>
      ) : (
        <Field id={id} label={t("dropReason")}>
          <Textarea
            id={id}
            value={reason}
            disabled={busy}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
          />
        </Field>
      )}
      {invalidDate && (
        <p className={styles.problem} role="alert">
          {t("newDatePast")}
        </p>
      )}
      <div className={styles.editorActions}>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
        {choosingDrop && (
          <Button
            variant="secondary"
            disabled={busy || !reason.trim()}
            onClick={() =>
              onStage({ ...base, action: "DROP", reason: reason.trim() })
            }
          >
            {t("apply")}
          </Button>
        )}
      </div>
    </div>
  );
}

function OverdueTask({
  task,
  context,
  decision,
  editor,
  busy,
  onEdit,
  onStage,
}: {
  task: Task;
  context: DayPlanContext;
  decision?: Decision;
  editor?: Editor;
  busy: boolean;
  onEdit(kind: Editor | null): void;
  onStage(decision: Decision): void;
}) {
  const t = useTranslations("DayPlan");
  const dir = useDirection();
  const row = useRef<HTMLLIElement>(null);
  const staged = Boolean(decision && !editor);
  const showChoices = !staged && (!editor || editor === "choice");
  const activeEditor = editor && editor !== "choice" ? editor : null;
  const canHandOver =
    task.canHandOver && context.people.some(({ id }) => id !== context.actorId);
  const more: Exclude<Choice, "TODAY">[] = canHandOver
    ? ["NEW_DATE", "HAND_OVER", "DROP"]
    : ["NEW_DATE", "DROP"];

  function focusRowControl() {
    requestAnimationFrame(() => {
      row.current
        ?.querySelector<HTMLElement>("[data-plan-row-control]")
        ?.focus({ preventScroll: true });
    });
  }

  function stage(next: Decision) {
    onStage(next);
    focusRowControl();
  }

  return (
    <li
      ref={row}
      className={styles.overdueTask}
      data-plan-task-id={task.id}
      data-staged={staged || undefined}
    >
      <div className={styles.taskInfo}>
        <bdi dir="auto" className={styles.taskTitle}>
          {task.title}
        </bdi>
        <p className={styles.original}>
          <CalendarDays size={15} aria-hidden="true" />
          <span>
            {t.rich("originalDeadline", {
              date: () => <DueDate date={task.dueDate} time={task.dueTime} />,
            })}
          </span>
        </p>
      </div>
      {staged && decision && (
        <div className={styles.rowActions}>
          <span className={styles.outcome}>
            <Check size={16} aria-hidden="true" />
            <span>
              <StagedChoice decision={decision} context={context} />
            </span>
          </span>
          <Button
            variant="ghost"
            data-plan-row-control=""
            disabled={busy}
            onClick={() => {
              onEdit("choice");
              focusRowControl();
            }}
          >
            {t("change")}
          </Button>
        </div>
      )}
      {showChoices && (
        <div className={styles.rowActions}>
          <Button
            variant="secondary"
            data-plan-row-control=""
            disabled={busy}
            onClick={() =>
              stage({
                taskId: task.id,
                updatedAt: task.updatedAt,
                action: "TODAY",
              })
            }
          >
            {t("choice.TODAY")}
          </Button>
          <DropdownMenu.Root dir={dir}>
            <DropdownMenu.Trigger asChild>
              <Button
                variant="ghost"
                className={styles.more}
                disabled={busy}
                aria-label={t("more")}
                title={t("more")}
              >
                <Ellipsis size={20} aria-hidden="true" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                aria-label={t("more")}
                className={styles.menu}
                sideOffset={4}
              >
                {more.map((choice) => (
                  <DropdownMenu.Item
                    key={choice}
                    className={styles.menuItem}
                    onSelect={() => requestAnimationFrame(() => onEdit(choice))}
                  >
                    {t(`choice.${choice}`)}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          {decision && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                onEdit(null);
                focusRowControl();
              }}
            >
              {t("cancel")}
            </Button>
          )}
        </div>
      )}
      {activeEditor && (
        <ChoiceEditor
          key={activeEditor}
          kind={activeEditor}
          task={task}
          context={context}
          decision={decision}
          busy={busy}
          onStage={stage}
          onCancel={() => {
            onEdit(null);
            focusRowControl();
          }}
        />
      )}
    </li>
  );
}

function SuggestionRow({
  task,
  checked,
  busy,
  onSelect,
}: {
  task: Suggestion;
  checked: boolean;
  busy: boolean;
  onSelect(checked: boolean): void;
}) {
  const t = useTranslations("DayPlan");
  return (
    <li className={styles.suggestion} data-plan-task-id={task.id}>
      <Checkbox
        checked={checked}
        disabled={busy}
        onCheckedChange={(value) => onSelect(value === true)}
        label={<bdi dir="auto">{task.title}</bdi>}
      />
      <span className={styles.suggestionReason}>
        {t(`reason.${task.reason}`)}
      </span>
    </li>
  );
}

type SheetProps = {
  context?: DayPlanContext | null;
  online: boolean;
  pending: boolean;
  error: boolean;
  onRetry(): void;
  onClose(): void;
  onSubmit(input: PlanInput): Promise<DayPlanProblem | undefined>;
  capture?: ReactNode;
};

function PlanSteps({
  context,
  online,
  pending,
  onSubmit,
  onClose,
  capture,
}: Pick<
  SheetProps,
  "online" | "pending" | "onSubmit" | "onClose" | "capture"
> & { context: DayPlanContext }) {
  const t = useTranslations("DayPlan");
  const [draft, setDraft] = useState<Draft>(() => ({
    context,
    decisions: new Map(),
    selections: new Map(),
    step: context.overdue.length ? "overdue" : "today",
    editor: null,
  }));
  const [captureOpen, setCaptureOpen] = useState(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  if (draft.context !== context) setDraft(reconcile(draft, context));
  const { step, decisions, selections, editor, problem } = draft;
  const triage = step === "overdue";
  const remaining = context.overdue.length - decisions.size;
  const included = context.overdue.filter(
    ({ id }) => decisions.get(id)?.action === "TODAY",
  );
  const count = included.length + selections.size;
  const hasOverdue = Boolean(context.overdue.length);
  const hasSuggestions = included.length > 0 || context.suggestions.length > 0;
  useEffect(() => {
    stepHeading.current?.focus();
  }, [step]);

  function setEditor(taskId: string, kind: Editor | null) {
    setDraft((current) => ({
      ...current,
      editor: kind ? { taskId, kind } : null,
    }));
  }

  function stage(decision: Decision) {
    setDraft((current) => ({
      ...current,
      editor: null,
      decisions: new Map(current.decisions).set(decision.taskId, decision),
      problem: undefined,
    }));
  }

  function select(task: Suggestion, checked: boolean) {
    setDraft((current) => {
      const next = new Map(current.selections);
      if (checked) next.set(task.id, task.updatedAt);
      else next.delete(task.id);
      return { ...current, selections: next, problem: undefined };
    });
  }

  function move(step: Step) {
    setDraft((current) => ({
      ...current,
      step,
      editor: null,
      problem: undefined,
    }));
  }

  async function start() {
    if (!online || pending || inFlight.current || remaining > 0) return;
    inFlight.current = true;
    setDraft((current) => ({ ...current, problem: undefined }));
    try {
      const failure = await onSubmit({
        actorId: context.actorId,
        date: context.today,
        decisions: context.overdue.flatMap(({ id }) => {
          const choice = decisions.get(id);
          return choice ? [choice] : [];
        }),
        selections: context.suggestions.flatMap(({ id }) => {
          const updatedAt = selections.get(id);
          return updatedAt ? [{ taskId: id, updatedAt }] : [];
        }),
      });
      if (failure) {
        setDraft((current) => ({ ...current, problem: failure }));
        requestAnimationFrame(() => feedback.current?.focus());
      }
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <section
      className={styles.step}
      data-day-plan-step={step}
      aria-labelledby="day-plan-step-heading"
    >
      <div className={styles.stepHeader}>
        {hasOverdue && (
          <p className={styles.progress}>
            {t("step", { step: triage ? 1 : 2, total: 2 })}
          </p>
        )}
        <h3 id="day-plan-step-heading" ref={stepHeading} tabIndex={-1}>
          {t(triage ? "overdue" : "today")}
        </h3>
      </div>
      {problem && (
        <p ref={feedback} className={styles.problem} role="alert" tabIndex={-1}>
          {t(problem)}
        </p>
      )}
      {triage ? (
        <ul className={styles.rows}>
          {context.overdue.map((task) => (
            <OverdueTask
              key={task.id}
              task={task}
              context={context}
              decision={decisions.get(task.id)}
              editor={editor?.taskId === task.id ? editor.kind : undefined}
              busy={pending}
              onEdit={(kind) => setEditor(task.id, kind)}
              onStage={stage}
            />
          ))}
        </ul>
      ) : (
        <>
          {hasSuggestions ? (
            <ul className={styles.rows}>
              {included.map((task) => (
                <li
                  className={styles.included}
                  key={task.id}
                  data-plan-task-id={task.id}
                  data-included=""
                >
                  <Check size={18} aria-hidden="true" />
                  <div>
                    <bdi dir="auto" className={styles.taskTitle}>
                      {task.title}
                    </bdi>
                    <span className={styles.includedNote}>
                      {t("fromOverdue")}
                    </span>
                  </div>
                </li>
              ))}
              {context.suggestions.map((task) => (
                <SuggestionRow
                  key={task.id}
                  task={task}
                  checked={selections.has(task.id)}
                  busy={pending}
                  onSelect={(value) => select(task, value)}
                />
              ))}
            </ul>
          ) : (
            <p className={styles.progress}>{t("empty")}</p>
          )}
          {capture && (
            <div className={styles.capture}>
              {captureOpen ? (
                capture
              ) : (
                <Button
                  variant="ghost"
                  disabled={pending}
                  onClick={() => setCaptureOpen(true)}
                >
                  <Plus size={16} aria-hidden="true" />
                  {t("addAnother")}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      <footer className={styles.footer}>
        {triage ? (
          <>
            {remaining > 0 && (
              <p role="status" className={styles.progress}>
                {t("remaining", { count: remaining })}
              </p>
            )}
            <div className={styles.footerActions}>
              <Button variant="secondary" disabled={pending} onClick={onClose}>
                {t("cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={pending || remaining > 0 || Boolean(editor)}
                onClick={() => move("today")}
              >
                {t("next")}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className={styles.counter} role="status">
              <strong>{t("planned", { count })}</strong>
              {context.usualCompleted !== null && (
                <span>
                  {t("usuallyFinish", { count: context.usualCompleted })}
                </span>
              )}
            </p>
            <div className={styles.footerActions}>
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() => (hasOverdue ? move("overdue") : onClose())}
              >
                {hasOverdue && <DirectionalIcon name="arrow-left" size={16} />}
                {t(hasOverdue ? "back" : "cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={!online || pending || remaining > 0}
                onClick={() => {
                  void start();
                }}
              >
                {t(pending ? "starting" : "start")}
              </Button>
            </div>
          </>
        )}
      </footer>
    </section>
  );
}

export function DayPlanDialog({
  actorId,
  onClose,
}: {
  actorId: string;
  onClose(saved: boolean): void;
}) {
  const t = useTranslations("DayPlan");
  const toast = useToast();
  const { online, saving: capturing } = useCapture();
  const query = useDayPlan(actorId, true);
  const { save, pending } = useDayPlanWrite(actorId);

  async function submit(draft: DayPlanDraft) {
    const problem = await save(draft);
    if (problem) {
      toast({ message: t(problem), tone: "error" });
      return problem;
    }
    onClose(true);
    toast({ message: t("saved") });
  }

  return (
    <DayPlanSheet
      context={query.data}
      online={online}
      pending={pending || capturing}
      error={query.isError}
      onRetry={() => void query.refetch()}
      onClose={() => {
        if (!pending) onClose(false);
      }}
      onSubmit={submit}
      capture={<InlinePlanCapture />}
    />
  );
}

function DayPlanSheet({
  context,
  online,
  pending,
  error,
  onRetry,
  onClose,
  onSubmit,
  capture,
}: SheetProps) {
  const t = useTranslations("DayPlan");
  const available = context && context.workingDay && !context.plannedAt;
  const closed = context && !available;
  const description = context?.plannedAt
    ? "alreadyPlanned"
    : closed
      ? "nonWorking"
      : "description";
  return (
    <Sheet
      open
      trigger={null}
      title={t("title")}
      description={t(description)}
      closeLabel={t("close")}
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <div data-day-plan="">
        {!online && context !== null && !closed && (
          <p className={styles.notice} role="status">
            {t("offline")}
          </p>
        )}
        {error && online && !closed && (
          <div className={styles.loadError}>
            <p role="alert" className={styles.problem}>
              {t("loadError")}
            </p>
            <Button variant="secondary" onClick={onRetry} disabled={pending}>
              {t("retry")}
            </Button>
          </div>
        )}
        {context === null && (
          <p className={styles.problem} role="alert">
            {t("noAccess")}
          </p>
        )}
        {context === undefined && online && !error && <PlanLoading />}
        {closed && <PlanClosed onClose={onClose} />}
        {available && (
          <PlanSteps
            key={`${context.actorId}:${context.today}`}
            context={context}
            online={online}
            pending={pending}
            onSubmit={onSubmit}
            onClose={onClose}
            capture={capture}
          />
        )}
      </div>
    </Sheet>
  );
}

function PlanClosed({ onClose }: { onClose(): void }) {
  const t = useTranslations("DayPlan");
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => action.current?.focus({ preventScroll: true }), []);
  return (
    <div className={styles.footerActions}>
      <Button ref={action} variant="secondary" onClick={onClose}>
        {t("backToMyDay")}
      </Button>
    </div>
  );
}

function PlanLoading() {
  const t = useTranslations("DayPlan");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 150);
    return () => clearTimeout(timer);
  }, []);
  return visible ? <Skeleton kind="row" label={t("loading")} /> : null;
}
