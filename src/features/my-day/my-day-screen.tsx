"use client";

import {
  Check,
  ChevronDown,
  CircleCheck,
  ClipboardList,
  LayoutDashboard,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import {
  lazy,
  Suspense,
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { EmptyState, type StatusLabels } from "../../components/ui/content";
import { Button } from "../../components/ui/basic-controls";
import { useToast } from "../../components/ui/overlays";
import { ignoreShortcut, taskShortcut } from "../../lib/keyboard-shortcuts";
import {
  groupMyDay,
  myDaySections,
  type MyDay,
  type MyDaySection,
  type MyDayTask,
} from "../../lib/my-day";
import { myRequestsPath } from "../../lib/workspace-links";
import { calendarWeekday } from "../../lib/time";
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
const firstUpcomingRows = 5;

function HomeSummary({ groups }: { groups: ReturnType<typeof groupMyDay> }) {
  const t = useTranslations("Home");
  const counts = [
    { section: "today", label: t("today"), count: groups.today.length },
    { section: "overdue", label: t("overdue"), count: groups.overdue.length },
    { section: "review", label: t("toReview"), count: groups.review.length },
    {
      section: "upcoming",
      label: t("upcoming"),
      count: groups.upcoming.length,
    },
  ];

  return (
    <ul className={styles.summary} aria-label={t("summary")} role="list">
      {counts.map(({ section, label, count }) => {
        const detail = (
          <>
            <span className={styles.summaryLabel}>{label}</span>
            <strong
              data-overdue={(section === "overdue" && count > 0) || undefined}
              className={styles.summaryCount}
            >
              {count}
            </strong>
          </>
        );
        return (
          <li key={section}>
            {count > 0 ? (
              <a
                className={styles.summaryItem}
                href={`#my-day-${section}-heading`}
              >
                {detail}
              </a>
            ) : (
              <div className={styles.summaryItem}>{detail}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function HomeWorkspaceLinks({
  today,
  canReadOverview,
}: {
  today?: string;
  canReadOverview: boolean;
}) {
  const t = useTranslations("Home");
  const shell = useTranslations("Shell");
  const reviewToday = today !== undefined && calendarWeekday(today) === 0;
  return (
    <nav className={styles.workspaceLinks} aria-label={t("workspace")}>
      <Link
        href="/review"
        className={styles.workspaceLink}
        prefetch={false}
        aria-label={reviewToday ? shell("reviewToday") : undefined}
      >
        <ClipboardList size={18} aria-hidden="true" />
        <span>{shell("review")} </span>
        {reviewToday && (
          <span className={styles.reviewToday}>{shell("todayBadge")}</span>
        )}
        <DirectionalIcon
          name="chevron-right"
          size={16}
          className={styles.linkChevron}
        />
      </Link>
      {canReadOverview && (
        <Link
          href="/overview"
          className={styles.workspaceLink}
          prefetch={false}
        >
          <LayoutDashboard size={18} aria-hidden="true" />
          <span>{t("teamOverview")}</span>
          <DirectionalIcon
            name="chevron-right"
            size={16}
            className={styles.linkChevron}
          />
        </Link>
      )}
    </nav>
  );
}

export function MyDayScreen({
  actorId,
  canReadOverview,
  initialData,
}: {
  actorId: string;
  canReadOverview: boolean;
  initialData?: MyDay;
}) {
  const t = useTranslations("MyDay");
  const home = useTranslations("Home");
  const requests = useTranslations("MyRequests");
  const status = useTranslations("Ui.status");
  const labels = useMemo<StatusLabels>(
    () => ({
      TODO: status("TODO"),
      IN_PROGRESS: status("IN_PROGRESS"),
      IN_REVIEW: status("IN_REVIEW"),
      DONE: status("DONE"),
      DROPPED: status("DROPPED"),
    }),
    [status],
  );
  const statusMenuLabel = status("menu");
  const locale = useLocale();
  const toast = useToast();
  const { enabled: shortcutsEnabled } = useShortcutPreference();
  const { online, open: openCapture } = useCaptureControls();
  const query = useMyDay(actorId, initialData);
  const { mutateAsync, isPending } = useMyDayAction(actorId);
  const [expanded, setExpanded] = useState({
    upcoming: false,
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
  const disabled = !online || isPending;

  const restoreFocus = useCallback(() => {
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
  }, []);
  function closePanel() {
    if (inFlight.current) return;
    setPanel(null);
    restoreFocus();
  }
  const openPanel = useCallback((next: Panel) => {
    if (inFlight.current) return;
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    splitAttempt.current = null;
    setPanel(next);
  }, []);

  const run = useCallback(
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
        await mutateAsync({ id, input });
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
          error instanceof MyDayApiError &&
          [401, 403, 404].includes(error.status)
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
    },
    [mutateAsync, restoreFocus, t, toast],
  );

  const handleAction = useCallback(
    (task: MyDayTask, action: TaskCommand) => {
      if (!online || inFlight.current || !taskCommands(task).includes(action))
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
    },
    [online, openPanel, run],
  );

  const resumeStartupAction = useEffectEvent(
    (taskId: string, action: string) => {
      if (action !== "START" && action !== "COMPLETE" && action !== "REOPEN")
        return;
      const task = day?.tasks.find(({ id }) => id === taskId);
      if (task && !disabled) handleAction(task, action);
    },
  );

  useLayoutEffect(() => {
    const press = window.mahammTakeHomeAction?.(list.current);
    if (press) resumeStartupAction(press.taskId, press.action);
  }, []);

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
      if (!disabled) handleAction(task, action);
    }
  }

  const firstName = day
    ? personName(day.actor, locale).trim().split(/\s+/u)[0]
    : undefined;
  const header = (
    <header className={styles.header}>
      <h1 ref={heading} tabIndex={-1} className={styles.pageTitle}>
        {home("title")}
      </h1>
      {day && (
        <p className={styles.welcome}>
          {firstName && (
            <span>
              {t.rich("greeting", {
                name: () => <bdi dir="auto">{firstName}</bdi>,
              })}
            </span>
          )}
          {firstName && <span aria-hidden="true">·</span>}
          <time dateTime={day.today}>
            {formatDate(day.today, locale, {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
          </time>
        </p>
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
      <div data-my-day="" className={styles.day}>
        {header}
        {notice ?? <MyDayLoadingRows />}
        <HomeWorkspaceLinks canReadOverview={canReadOverview} />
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
    const today = section === "today";
    const waiting = section === "waiting";
    if (today && allDone) {
      return (
        <section
          key={section}
          className={styles.allDone}
          aria-labelledby="my-day-today-heading"
        >
          <CircleCheck size={32} aria-hidden="true" />
          <h3 id="my-day-today-heading">{t("allDoneTitle")}</h3>
        </section>
      );
    }
    if (!tasks.length && !today && !waiting) return null;
    const done = section === "done";
    const overdue = section === "overdue";
    const upcoming = section === "upcoming";
    const collapsible = (waiting && tasks.length > 0) || done;
    const collapsed = collapsible && !expanded[section];
    const headingId = `my-day-${section}-heading`;
    const listId = `my-day-${section}-rows`;
    const visible = collapsed
      ? []
      : upcoming && !expanded.upcoming
        ? tasks.slice(0, firstUpcomingRows)
        : tasks;
    const label = done ? t("done", { count: tasks.length }) : t(section);
    return (
      <section
        key={section}
        className={styles.section}
        aria-labelledby={headingId}
        data-waiting={waiting || undefined}
      >
        <h3
          id={headingId}
          className={styles.sectionHeading}
          data-overdue={overdue || undefined}
          tabIndex={collapsible ? undefined : -1}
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
        </h3>
        {waiting && (
          <Link
            href={myRequestsPath}
            prefetch={false}
            className={styles.requestsLink}
          >
            {requests("title")}
          </Link>
        )}
        {!tasks.length ? (
          today && <p className={styles.todayEmpty}>{t("todayEmpty")}</p>
        ) : (
          <fieldset
            className={styles.rowControls}
            disabled={disabled}
            hidden={collapsed}
          >
            <ul id={listId} className={styles.rows}>
              {visible.map((task) => (
                <li data-task-id={task.id} key={task.id}>
                  <DayTaskRow
                    actorId={currentDay.actor.id}
                    now={currentDay.now}
                    today={currentDay.today}
                    holidays={currentDay.holidays}
                    decisionRules={currentDay.decisionRules}
                    task={task}
                    section={section}
                    selected={task.id === focusId || task.id === panel?.taskId}
                    disabled={!online}
                    labels={labels}
                    statusMenuLabel={statusMenuLabel}
                    onTaskAction={handleAction}
                  />
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        {upcoming && tasks.length > firstUpcomingRows && (
          <Button
            className={styles.showMore}
            variant="ghost"
            aria-expanded={expanded.upcoming}
            aria-controls={listId}
            onClick={() =>
              setExpanded((state) => ({ ...state, upcoming: !state.upcoming }))
            }
          >
            {expanded.upcoming
              ? t("showLess")
              : t("showMore", { count: tasks.length - firstUpcomingRows })}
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
        <HomeSummary groups={groups} />
        <HomeWorkspaceLinks
          today={day.today}
          canReadOverview={canReadOverview}
        />
        <div className={styles.work}>
          <h2 id="my-day-work-heading" className={styles.workHeading}>
            {t("title")}
          </h2>
          <DayPlanEntry day={day} heading={heading} empty={empty} />
          <DailyDigest actorId={actorId} online={online} />
          {empty ? (
            <>
              <div className={styles.empty}>
                <EmptyState
                  headingLevel={3}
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
              {renderSection("waiting", day)}
            </>
          ) : (
            <div
              ref={list}
              data-my-day-list=""
              className={styles.list}
              tabIndex={0}
              role="region"
              aria-labelledby="my-day-work-heading"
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
            busy={isPending}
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
            busy={isPending}
            onClose={closePanel}
            onSubmit={(input) => run(activeTask.id, input, true)}
          />
        </Suspense>
      )}
    </div>
  );
}
