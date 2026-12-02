"use client";

import { Check, CircleCheck, ChevronDown, Plus } from "lucide-react";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import { lazy, Suspense, useRef, useState, type KeyboardEvent } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { EmptyState } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { useToast } from "../../components/ui/overlays";
import { ignoreShortcut, taskShortcut } from "../../lib/keyboard-shortcuts";
import {
  groupMyDay,
  myDaySections,
  type MyDay,
  type MyDaySection,
  type MyDayTask,
} from "../../lib/my-day";
import { addCalendarDays, startOfWorkWeek } from "../../lib/time";
import { useCaptureControls } from "../capture/provider";
import { DayPlanEntry } from "../day-plan/day-plan-entry";
import { useShortcutPreference } from "../search/keyboard-preference";
import { DailyDigest } from "./daily-digest";
import {
  MyDayApiError,
  useMyDay,
  useMyDayAction,
  type MyDayAction,
} from "./data";
import styles from "./my-day-screen.module.css";
import { MyDayLoadingRows } from "./my-day-loading";
import { LoadingSheet } from "./loading-sheet";
import type { ActionProblem } from "./task-dialogs";
import {
  DayTaskRow,
  formatDate,
  personName,
  requiresForm,
  taskCommands,
  type FormCommand,
  type TaskCommand,
} from "./task-row";

const TaskActionSheet = lazy(() =>
  import("./task-dialogs").then(({ TaskActionSheet }) => ({
    default: TaskActionSheet,
  })),
);
const TaskSplitSheet = lazy(() =>
  import("./task-split-fields").then(({ TaskSplitSheet }) => ({
    default: TaskSplitSheet,
  })),
);

type Panel =
  | { kind: FormCommand | "WIP"; taskId: string }
  | { kind: "SPLIT"; taskId: string; taskTitle: string; revision: string };
const firstWeekRows = 5;

function WeekGlance({ day }: { day: MyDay }) {
  const locale = useLocale();
  const t = useTranslations("MyDay");
  const week = startOfWorkWeek(day.today);
  const dates = Array.from({ length: 5 }, (_, offset) =>
    addCalendarDays(week, offset),
  );
  const ownedWork = day.tasks.filter(
    (task) =>
      task.ownerId === day.actor.id &&
      task.status !== "DROPPED" &&
      task.status !== "DONE",
  );

  return (
    <aside className={styles.glance} aria-labelledby="my-day-glance-heading">
      <h2 id="my-day-glance-heading">{t("glance")}</h2>
      <ol className={styles.calendar}>
        {dates.map((date) => {
          const count = ownedWork.filter(
            (task) =>
              (task.plannedDate === day.today
                ? task.plannedDate
                : task.dueDate) === date,
          ).length;
          return (
            <li
              key={date}
              className={styles.calendarDate}
              data-current={date === day.today || undefined}
            >
              <time
                dateTime={date}
                aria-current={date === day.today ? "date" : undefined}
              >
                <span aria-hidden="true">
                  {formatDate(date, locale, { weekday: "short" })}
                </span>
                <span className="sr-only">
                  {t("calendarDay", {
                    date: formatDate(date, locale, { dateStyle: "full" }),
                    count,
                  })}
                </span>
              </time>
              <span className={styles.dots} aria-hidden="true">
                {Array.from({ length: Math.min(count, 3) }, (_, index) => (
                  <span key={index} />
                ))}
              </span>
            </li>
          );
        })}
      </ol>
      <div className={styles.inboxHeading}>
        <h3>{t("inboxPreview")}</h3>
        <Link href="/inbox" aria-label={t("openInbox")} title={t("openInbox")}>
          <DirectionalIcon name="arrow-right" size={18} />
        </Link>
      </div>
      {day.inbox.length > 0 ? (
        <ul className={styles.inboxPreview}>
          {day.inbox.map((request) => (
            <li key={request.id}>
              <bdi dir="auto" className={styles.requestTitle}>
                {request.title}
              </bdi>
              <div className={styles.requestFrom}>
                <bdi dir="auto">{personName(request.requester, locale)}</bdi>
                {request.fromChairman && <span>{t("fromChairman")}</span>}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.inboxEmpty}>{t("inboxEmpty")}</p>
      )}
    </aside>
  );
}

export function MyDayScreen({
  actorId,
  initialData,
}: {
  actorId: string;
  initialData?: MyDay;
}) {
  const t = useTranslations("MyDay");
  const locale = useLocale();
  const toast = useToast();
  const { enabled: shortcutsEnabled } = useShortcutPreference();
  const { online, open: openCapture } = useCaptureControls();
  const query = useMyDay(actorId, initialData);
  const mutation = useMyDayAction(actorId);
  const [expanded, setExpanded] = useState({
    week: false,
    waiting: false,
    done: false,
  });
  const [focusId, setFocusId] = useState<string>();
  const [panel, setPanel] = useState<Panel | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const inFlight = useRef(false);
  const splitAttempt = useRef<{
    title: string;
    dueDate: string;
    id: string;
  } | null>(null);
  const day = query.data;
  const activeTask = panel && day?.tasks.find(({ id }) => id === panel.taskId);
  const splitPanel = panel?.kind === "SPLIT" ? panel : null;
  const taskPanel = panel?.kind !== "SPLIT" ? panel : null;
  const disabled = !online || mutation.isPending;

  function restoreFocus() {
    const previous = returnFocus.current;
    returnFocus.current = null;
    if (!previous) return;
    requestAnimationFrame(() => {
      const current = document.activeElement;
      if (
        current?.isConnected &&
        current !== document.body &&
        current !== document.documentElement &&
        current !== previous
      )
        return;
      if (previous.isConnected && !previous.matches(":disabled"))
        previous.focus({ preventScroll: true });
      else (list.current ?? heading.current)?.focus({ preventScroll: true });
    });
  }
  function closePanel() {
    if (inFlight.current) return;
    setPanel(null);
    restoreFocus();
  }
  function openPanel(next: Panel) {
    if (inFlight.current) return;
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    splitAttempt.current = null;
    setPanel(next);
  }

  async function run(
    id: string,
    input: MyDayAction,
    fromPanel = false,
  ): Promise<ActionProblem | undefined> {
    if (!navigator.onLine) return "offline";
    if (inFlight.current) return undefined;
    if (!fromPanel) {
      returnFocus.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    inFlight.current = true;
    try {
      await mutation.mutateAsync({ id, input });
      setPanel(null);
      restoreFocus();
      toast({ message: t("saved") });
    } catch (error) {
      if (
        input.action === "START" &&
        !input.startAnyway &&
        error instanceof MyDayApiError &&
        error.code === "WIP_LIMIT"
      ) {
        setPanel({ kind: "WIP", taskId: id });
        return undefined;
      }
      const problem =
        error instanceof MyDayApiError && [401, 403, 404].includes(error.status)
          ? "noAccess"
          : error instanceof MyDayApiError && error.status === 409
            ? "changed"
            : "couldNotSave";
      const accessLost =
        error instanceof MyDayApiError && [401, 404].includes(error.status);
      const splitConflict = input.action === "SPLIT" && problem === "changed";
      if (fromPanel && !accessLost && !splitConflict) return problem;
      if (accessLost || splitConflict) setPanel(null);
      restoreFocus();
      toast({
        message: t(problem),
        tone: "error",
        action:
          problem === "couldNotSave"
            ? {
                label: t("retry"),
                onClick: () => {
                  void run(id, input);
                },
              }
            : undefined,
      });
    } finally {
      inFlight.current = false;
    }
  }

  function handleAction(task: MyDayTask, action: TaskCommand) {
    if (disabled || inFlight.current || !taskCommands(task).includes(action))
      return;
    if (action === "SPLIT") {
      if (task.splitRevision)
        openPanel({
          kind: action,
          taskId: task.id,
          taskTitle: task.title,
          revision: task.splitRevision,
        });
    } else if (requiresForm(action))
      openPanel({ kind: action, taskId: task.id });
    else if (action === "START")
      void run(task.id, { action, startAnyway: false });
    else void run(task.id, { action });
  }

  function listShortcut(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !shortcutsEnabled ||
      event.defaultPrevented ||
      ignoreShortcut(event.nativeEvent) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !(event.target instanceof HTMLElement) ||
      !list.current?.contains(event.target) ||
      document.querySelector('[role="dialog"], [role="menu"]')
    )
      return;
    const row = event.target.closest<HTMLElement>("[data-task-id]");
    if (!event.shiftKey && (event.code === "KeyJ" || event.code === "KeyK")) {
      const steps = Array.from(
        list.current.querySelectorAll<HTMLAnchorElement>("[data-task-open]"),
      );
      if (steps.length === 0) return;
      const index = steps.findIndex((target) => row?.contains(target));
      const next =
        event.code === "KeyJ"
          ? Math.min(index + 1, steps.length - 1)
          : index === -1
            ? steps.length - 1
            : Math.max(0, index - 1);
      event.preventDefault();
      steps[next]?.focus();
      return;
    }
    const task = day?.tasks.find(({ id }) => id === row?.dataset.taskId);
    if (!task) return;
    const action = taskShortcut(event, task.isBlocked);
    if (action && taskCommands(task).includes(action)) {
      event.preventDefault();
      handleAction(task, action);
    }
  }

  const firstName = day
    ? personName(day.actor, locale).trim().split(/\s+/u)[0]
    : undefined;
  const header = (
    <header className={styles.header}>
      <h1 ref={heading} tabIndex={-1}>
        {day
          ? t.rich("greeting", {
              name: () => <bdi dir="auto">{firstName}</bdi>,
            })
          : t("title")}
      </h1>
      {day && (
        <time dateTime={day.today}>
          {formatDate(day.today, locale, {
            weekday: "long",
            day: "numeric",
            month: "long",
          })}
        </time>
      )}
      <Link href="/my-tasks" prefetch={false} className={styles.allTasksLink}>
        {t("allTasks")}
      </Link>
    </header>
  );
  const notice = !online ? (
    <p className={styles.notice} role="status">
      {t("offline")}
    </p>
  ) : query.isError ? (
    <div className={styles.problem}>
      <p role="alert">{t("unavailable")}</p>
      <Button onClick={() => void query.refetch()}>{t("retry")}</Button>
    </div>
  ) : null;

  if (!day)
    return (
      <div data-my-day="">
        {header}
        {notice ?? <MyDayLoadingRows />}
      </div>
    );

  const groups = groupMyDay(day);
  const empty = !myDaySections.some((section) => groups[section].length > 0);
  const allDone =
    groups.done.length > 0 &&
    !groups.review.length &&
    !groups.overdue.length &&
    !groups.today.length;

  function renderSection(section: MyDaySection, currentDay: MyDay) {
    const tasks = groups[section];
    if (section === "today" && allDone) {
      return (
        <section
          key={section}
          className={styles.allDone}
          aria-labelledby="my-day-today-heading"
        >
          <CircleCheck size={32} aria-hidden="true" />
          <h2 id="my-day-today-heading">{t("allDoneTitle")}</h2>
        </section>
      );
    }
    if (!tasks.length && section !== "today") return null;
    const done = section === "done";
    const overdue = section === "overdue";
    const week = section === "week";
    const collapsible = section === "waiting" || done;
    const collapsed = collapsible && !expanded[section];
    const headingId = `my-day-${section}-heading`;
    const listId = `my-day-${section}-rows`;
    const visible = collapsed
      ? []
      : week && !expanded.week
        ? tasks.slice(0, firstWeekRows)
        : tasks;
    const label = done ? t("done", { count: tasks.length }) : t(section);
    return (
      <section
        key={section}
        className={styles.section}
        aria-labelledby={headingId}
      >
        <h2
          id={headingId}
          className={styles.sectionHeading}
          data-overdue={overdue || undefined}
        >
          {collapsible ? (
            <button
              type="button"
              aria-expanded={!collapsed}
              aria-controls={listId}
              onClick={() =>
                setExpanded((state) => ({
                  ...state,
                  [section]: !state[section],
                }))
              }
            >
              {collapsed ? (
                <DirectionalIcon name="chevron-right" size={18} />
              ) : (
                <ChevronDown aria-hidden="true" size={18} />
              )}
              {label}
              {done && (
                <Check
                  size={18}
                  className={styles.doneIcon}
                  aria-hidden="true"
                />
              )}
            </button>
          ) : (
            <>
              {label}
              {overdue && (
                <bdi className={styles.sectionCount}>{tasks.length}</bdi>
              )}
            </>
          )}
        </h2>
        {!tasks.length ? (
          <p className={styles.todayEmpty}>{t("todayEmpty")}</p>
        ) : (
          <ul id={listId} className={styles.rows} hidden={collapsed}>
            {visible.map((task) => (
              <li data-task-id={task.id} key={task.id}>
                <DayTaskRow
                  day={currentDay}
                  task={task}
                  section={section}
                  selected={task.id === focusId || task.id === panel?.taskId}
                  disabled={disabled}
                  onAction={(action) => handleAction(task, action)}
                />
              </li>
            ))}
          </ul>
        )}
        {week && tasks.length > firstWeekRows && (
          <Button
            className={styles.showMore}
            variant="ghost"
            aria-expanded={expanded.week}
            aria-controls={listId}
            onClick={() =>
              setExpanded((state) => ({ ...state, week: !state.week }))
            }
          >
            {expanded.week
              ? t("showLess")
              : t("showMore", { count: tasks.length - firstWeekRows })}
          </Button>
        )}
      </section>
    );
  }

  return (
    <div data-my-day="" className={styles.day}>
      {header}
      {notice}
      <div className={styles.layout}>
        <div className={styles.work}>
          <DayPlanEntry day={day} heading={heading} empty={empty} />
          <DailyDigest actorId={actorId} online={online} />
          {empty ? (
            <div className={styles.empty}>
              <EmptyState
                headingLevel={2}
                title={t("emptyTitle")}
                description={t("emptyDescription")}
                action={
                  <Button variant="primary" onClick={() => openCapture()}>
                    <Plus size={18} aria-hidden="true" />
                    {t("addTask")}
                  </Button>
                }
              />
            </div>
          ) : (
            <div
              ref={list}
              data-my-day-list=""
              className={styles.list}
              tabIndex={0}
              role="region"
              aria-label={t("title")}
              onKeyDown={listShortcut}
              onFocusCapture={(event) =>
                setFocusId(
                  (event.target as HTMLElement).closest<HTMLElement>(
                    "[data-task-id]",
                  )?.dataset.taskId,
                )
              }
              onBlurCapture={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget))
                  setFocusId(undefined);
              }}
            >
              {myDaySections.map((section) => renderSection(section, day))}
            </div>
          )}
        </div>
        <WeekGlance day={day} />
      </div>
      {splitPanel && activeTask && (
        <Suspense
          fallback={
            <LoadingSheet
              title={<bdi dir="auto">{splitPanel.taskTitle}</bdi>}
              label={t("loadingAction")}
              onClose={closePanel}
            />
          }
        >
          <TaskSplitSheet
            key={splitPanel.taskId}
            taskTitle={splitPanel.taskTitle}
            today={day.today}
            holidays={day.holidays}
            online={online}
            busy={mutation.isPending}
            onClose={closePanel}
            onSubmit={({ title, dueDate }) => {
              if (
                splitAttempt.current?.title !== title ||
                splitAttempt.current.dueDate !== dueDate
              )
                splitAttempt.current = {
                  title,
                  dueDate,
                  id: crypto.randomUUID(),
                };
              return run(
                splitPanel.taskId,
                {
                  action: "SPLIT",
                  title,
                  dueDate,
                  revision: splitPanel.revision,
                  decisionId: splitAttempt.current.id,
                },
                true,
              );
            }}
          />
        </Suspense>
      )}
      {taskPanel && activeTask && (
        <Suspense
          fallback={
            <LoadingSheet
              title={<bdi dir="auto">{activeTask.title}</bdi>}
              label={t("loadingAction")}
              onClose={closePanel}
            />
          }
        >
          <TaskActionSheet
            key={`${taskPanel.taskId}:${taskPanel.kind}`}
            actorId={day.actor.id}
            task={activeTask}
            day={day}
            command={taskPanel.kind}
            online={online}
            busy={mutation.isPending}
            onClose={closePanel}
            onSubmit={(input) => run(activeTask.id, input, true)}
          />
        </Suspense>
      )}
    </div>
  );
}
