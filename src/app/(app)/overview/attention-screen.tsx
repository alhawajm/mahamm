"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import * as DropdownMenu from "radix-ui/dropdown-menu";
import { useDirection } from "radix-ui/direction";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Skeleton } from "../../../components/ui/content";
import { Button } from "../../../components/ui/controls";
import { useToast } from "../../../components/ui/overlays";
import { useCaptureControls } from "../../../features/capture/provider";
import { MyDayApiError, type MyDayAction } from "../../../features/my-day/data";
import {
  TaskActionSheet,
  type ActionProblem,
} from "../../../features/my-day/task-dialogs";
import { TaskSplitSheet } from "../../../features/my-day/task-split-fields";
import { usePersonName } from "../../../features/projects/project-controls";
import type {
  OverviewAttentionDecision,
  OverviewAttentionTask,
} from "../../../lib/overview-attention";
import { overviewAttentionLimit } from "../../../lib/overview-attention";
import type { OverviewSupplementalAttention } from "../../../lib/overview-dashboard";
import type { TaskSplitInput } from "../../../lib/task-split";
import {
  useOverviewAttention,
  useOverviewAttentionDecision,
} from "./attention-data";
import styles from "./attention-screen.module.css";

const decisionLabels = {
  SCHEDULE: "NEW_DATE",
  HAND_OVER: "HAND_OVER",
  SPLIT: "SPLIT",
  DROP: "DROP",
} as const;
type AttentionCommand = keyof typeof decisionLabels;
type AttentionFormAction = MyDayAction | ({ action: "SPLIT" } & TaskSplitInput);

function OverviewDecisionMenu({
  task,
  canHandOver,
  disabled,
  onChoose,
}: {
  task: OverviewAttentionTask;
  canHandOver: boolean;
  disabled: boolean;
  onChoose(command: AttentionCommand, opener: HTMLButtonElement | null): void;
}) {
  const t = useTranslations("WeeklyReview");
  const direction = useDirection();
  const trigger = useRef<HTMLButtonElement>(null);
  const choices: AttentionCommand[] = ["SCHEDULE"];
  if (canHandOver) choices.push("HAND_OVER");
  if (task.canSplit) choices.push("SPLIT");
  choices.push("DROP");
  return (
    <DropdownMenu.Root dir={direction}>
      <DropdownMenu.Trigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          disabled={disabled}
          aria-describedby={`overview-title-${task.id}`}
        >
          {t("decide")}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={styles.menu}
          align="end"
          sideOffset={4}
        >
          {choices.map((command) => (
            <DropdownMenu.Item
              key={command}
              className={styles.menuItem}
              onSelect={() =>
                requestAnimationFrame(() => onChoose(command, trigger.current))
              }
            >
              {t(`actions.${decisionLabels[command]}`)}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function OverviewLoading() {
  const t = useTranslations("Overview");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 150);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? <Skeleton kind="row" label={t("loading")} /> : null;
}

export function OverviewAttentionList({
  tasks,
  renderActions,
  supplemental,
}: {
  tasks: readonly OverviewAttentionTask[];
  renderActions?: (task: OverviewAttentionTask) => ReactNode;
  supplemental?: ReactNode;
}) {
  const t = useTranslations("Overview");
  const name = usePersonName();
  if (!tasks.length && !supplemental)
    return <p className={styles.notice}>{t("empty")}</p>;

  return (
    <ul className={styles.list}>
      {tasks.map((task) => (
        <li
          className={styles.row}
          data-overview-attention-row
          data-overview-task={task.id}
          key={task.id}
        >
          <div className={styles.task}>
            <Link
              className={styles.taskLink}
              href={`/tasks/${encodeURIComponent(task.id)}`}
              id={`overview-title-${task.id}`}
            >
              <bdi dir="auto">{task.title}</bdi>
            </Link>
            <div className={styles.facts}>
              <span>
                {t("daysLate", {
                  days: task.daysLate,
                  number: String(task.daysLate),
                })}
              </span>
              <bdi dir="auto">{name(task.owner)}</bdi>
              {task.project && <bdi dir="auto">{task.project.name}</bdi>}
            </div>
          </div>
          {renderActions?.(task)}
        </li>
      ))}
      {supplemental}
    </ul>
  );
}

function SupplementalAttention({
  row,
}: {
  row: OverviewSupplementalAttention;
}) {
  const t = useTranslations("OverviewDashboard.reasons");
  const projects = useTranslations("Projects");
  const name = usePersonName();
  if (row.kind === "EVENT") {
    return (
      <li className={styles.row} data-overview-attention-row>
        <div className={styles.task}>
          <Link
            className={styles.taskLink}
            href={`/projects/${encodeURIComponent(row.project.id)}`}
          >
            <bdi dir="auto">{row.project.name}</bdi>
          </Link>
          <div className={styles.facts}>
            {projects(`health.${row.health.status}`)} ·{" "}
            {projects(`reason.${row.health.reason}`, {
              count: row.health.count,
            })}
          </div>
        </div>
      </li>
    );
  }

  if (row.kind === "WORKLOAD") {
    return (
      <li className={styles.row} data-overview-attention-row>
        <div className={styles.task}>
          <Link
            className={styles.taskLink}
            href={`/team/${encodeURIComponent(row.person.id)}`}
          >
            <bdi dir="auto">{name(row.person)}</bdi>
          </Link>
          <div className={styles.facts}>
            {t("workload", { count: row.count, number: String(row.count) })}
          </div>
        </div>
      </li>
    );
  }
  return (
    <li
      className={styles.row}
      data-overview-attention-row
      data-overview-task={row.task.id}
    >
      <div className={styles.task}>
        <Link
          className={styles.taskLink}
          href={`/tasks/${encodeURIComponent(row.task.id)}`}
        >
          <bdi dir="auto">{row.task.title}</bdi>
        </Link>
        <div className={styles.facts}>
          <span>
            {row.kind === "BLOCKED"
              ? t("blocked", {
                  days: row.blockedDays,
                  number: String(row.blockedDays),
                })
              : t("rollover", {
                  count: row.rolloverCount,
                  number: String(row.rolloverCount),
                })}
          </span>
          <bdi dir="auto">{name(row.task.owner)}</bdi>
          {row.task.project && <bdi dir="auto">{row.task.project.name}</bdi>}
        </div>
      </div>
    </li>
  );
}

export function OverviewAttentionSection({
  actorId,
  supplemental,
}: {
  actorId: string;
  supplemental: readonly OverviewSupplementalAttention[];
}) {
  const t = useTranslations("Overview");
  const taskMessages = useTranslations("MyDay");
  const toast = useToast();
  const { online } = useCaptureControls();
  const query = useOverviewAttention(actorId, online);
  const write = useOverviewAttentionDecision(actorId);
  const [panel, setPanel] = useState<{
    command: AttentionCommand;
    task: OverviewAttentionTask;
  } | null>(null);
  const openedBy = useRef<HTMLButtonElement | null>(null);
  const attempt = useRef<{
    key: string;
    decision: OverviewAttentionDecision;
  } | null>(null);
  const loadedData = query.isFetchedAfterMount ? query.data : undefined;
  const data = online && !query.isError ? loadedData : undefined;
  const additional = data
    ? supplemental
        .filter(
          (row) =>
            !("task" in row) ||
            !data.tasks.some(({ id }) => id === row.task.id),
        )
        .slice(0, overviewAttentionLimit - data.tasks.length)
    : [];
  const loading = online && !query.isError && data === undefined;
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useCallback(() => heading.current?.focus(), []);
  const panelData = panel?.command === "SPLIT" ? loadedData : data;
  const currentTask =
    panel && panelData?.tasks.find(({ id }) => id === panel.task.id);
  if (panel && !currentTask && !write.isPending) setPanel(null);
  const preserveRetryFocus = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return;
      return () => {
        if (document.activeElement !== button) return;
        queueMicrotask(() => {
          if (!button.isConnected && document.activeElement === document.body)
            focusHeading();
        });
      };
    },
    [focusHeading],
  );

  async function decide(
    input: AttentionFormAction,
  ): Promise<ActionProblem | undefined> {
    if (!online) return "offline";
    if (!panel || !currentTask || write.isPending) return "changed";
    const parts =
      input.action === "SCHEDULE"
        ? { action: "NEW_DATE" as const, dueDate: input.dueDate }
        : input.action === "HAND_OVER"
          ? { action: input.action, ownerId: input.ownerId }
          : input.action === "DROP"
            ? { action: input.action, reason: input.reason }
            : input.action === "SPLIT"
              ? {
                  action: input.action,
                  title: input.title,
                  dueDate: input.dueDate,
                }
              : null;
    if (!parts) return "changed";
    const key = JSON.stringify(parts);
    if (attempt.current?.key !== key) {
      attempt.current = {
        key,
        decision: {
          ...parts,
          taskId: panel.task.id,
          // Background refreshes can update the row while the form is open.
          revision: panel.task.revision,
          decisionId: crypto.randomUUID(),
        },
      };
    }
    try {
      await write.mutateAsync(attempt.current.decision);
      setPanel(null);
      toast({ message: taskMessages("saved") });
    } catch (error) {
      const status = error instanceof MyDayApiError ? error.status : 0;
      const denied = [401, 403, 404].includes(status);
      if (status >= 400 && status < 500) attempt.current = null;
      if (denied || status === 409) setPanel(null);
      toast({
        message: taskMessages(
          denied ? "noAccess" : status === 409 ? "changed" : "couldNotSave",
        ),
        tone: "error",
      });
    }
  }

  function restoreDecisionFocus(event: Event) {
    event.preventDefault();
    const trigger = openedBy.current;
    if (trigger?.isConnected && !trigger.disabled)
      trigger.focus({ preventScroll: true });
    else focusHeading();
  }

  return (
    <>
      <section
        className={styles.attention}
        data-overview-attention
        aria-labelledby={headingId}
        aria-busy={loading || undefined}
      >
        <h2 ref={heading} tabIndex={-1} id={headingId}>
          {t("attention")}
        </h2>
        {!online && (
          <p role="status" className={styles.notice}>
            {t("offline")}
          </p>
        )}
        {online && query.isError && (
          <div className={styles.error}>
            <p role="alert">{t("unavailable")}</p>
            <Button
              ref={preserveRetryFocus}
              aria-disabled={query.isFetching || undefined}
              onClick={() => {
                if (!query.isFetching) void query.refetch();
              }}
            >
              {t("retry")}
            </Button>
          </div>
        )}
        {data === null && (
          <p className={styles.notice} role="alert">
            {t("noAccess")}
          </p>
        )}
        {loading && <OverviewLoading />}
        {data && (
          <OverviewAttentionList
            tasks={data.tasks}
            supplemental={
              additional.length
                ? additional.map((row) => (
                    <SupplementalAttention
                      key={`${row.kind}:${row.kind === "EVENT" ? row.project.id : row.kind === "WORKLOAD" ? row.person.id : row.task.id}`}
                      row={row}
                    />
                  ))
                : undefined
            }
            renderActions={(task) => (
              <OverviewDecisionMenu
                task={task}
                canHandOver={
                  task.canHandOver &&
                  data.people.some(
                    ({ id, active }) => active && id !== task.owner.id,
                  )
                }
                disabled={write.isPending}
                onChoose={(command, trigger) => {
                  if (write.isPending) return;
                  openedBy.current = trigger;
                  attempt.current = null;
                  setPanel({ command, task });
                }}
              />
            )}
          />
        )}
      </section>
      {panelData &&
        panel &&
        (currentTask || write.isPending) &&
        (panel.command === "SPLIT" ? (
          <TaskSplitSheet
            taskTitle={panel.task.title}
            today={panelData.today}
            holidays={panelData.holidays}
            online={online}
            busy={write.isPending}
            onSubmit={(fields) => decide({ action: "SPLIT", ...fields })}
            onClose={() => setPanel(null)}
            onCloseAutoFocus={restoreDecisionFocus}
          />
        ) : (
          <TaskActionSheet
            actorId={actorId}
            task={{
              ...panel.task,
              ownerId: panel.task.owner.id,
              isPrivate: false,
            }}
            day={panelData}
            command={panel.command}
            online={online}
            busy={write.isPending}
            onSubmit={decide}
            onClose={() => setPanel(null)}
            onCloseAutoFocus={restoreDecisionFocus}
          />
        ))}
    </>
  );
}
