"use client";

import { Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { SectionHeader, Skeleton } from "../../components/ui/content";
import { Button, Field, Select } from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import type { EventPlan } from "../../lib/event-plan";
import type { ProjectPerson } from "../../lib/projects";
import type { TaskDto } from "../../lib/tasks";
import { calendarDateToStorage } from "../../lib/time";
import { formatDate } from "../my-day/task-row";
import {
  hidesCachedProjectContent,
  useAssignEventStep,
  useProjectEventPlan,
} from "./data";
import { usePersonName } from "./project-controls";
import styles from "./project-event.module.css";

const dayMs = 86_400_000;
function daysFrom(from: string, to: string) {
  return (
    (calendarDateToStorage(to).getTime() -
      calendarDateToStorage(from).getTime()) /
    dayMs
  );
}

export function EventCountdown({
  date,
  today,
  banner = false,
}: {
  date: string;
  today: string;
  banner?: boolean;
}) {
  const t = useTranslations("EventPlan");
  const locale = useLocale();
  const remaining = daysFrom(today, date);
  const count = Math.abs(remaining);
  const context =
    remaining === 0
      ? t("eventToday")
      : t(remaining > 0 ? "inDays" : "daysAgo", {
          count,
          number: String(count),
        });

  return (
    <span
      className={banner ? styles.banner : styles.countdown}
      data-event-countdown={remaining}
    >
      {banner && <Sparkles aria-hidden="true" size={16} />}
      <time dateTime={date}>
        {formatDate(date, locale, { dateStyle: "medium" })}
      </time>
      <span aria-hidden="true">·</span>
      <span>{context}</span>
    </span>
  );
}

export function EventTaskWeeks({
  date,
  tasks,
  renderTasks,
}: {
  date: string;
  tasks: TaskDto[];
  renderTasks: (tasks: TaskDto[]) => ReactNode;
}) {
  const t = useTranslations("EventPlan");
  const byWeek = new Map<number, TaskDto[]>();
  const undated: TaskDto[] = [];
  for (const task of tasks) {
    if (!task.dueDate) {
      undated.push(task);
      continue;
    }
    const delta = daysFrom(date, task.dueDate);
    const week = Math.sign(delta) * Math.ceil(Math.abs(delta) / 7);
    const group = byWeek.get(week) ?? [];
    group.push(task);
    byWeek.set(week, group);
  }
  const groups = [...byWeek]
    .sort(([first], [second]) => first - second)
    .map(([week, rows]) => {
      const count = Math.abs(week);
      return {
        week,
        id: `event-week-${week}`,
        label:
          week === 0
            ? t("eventDay")
            : t(week < 0 ? "weeksBefore" : "weeksAfter", {
                count,
                number: String(count),
              }),
        rows: rows.sort((first, second) =>
          (first.dueDate ?? "").localeCompare(second.dueDate ?? ""),
        ),
      };
    });
  return (
    <>
      {groups.length > 0 && (
        <nav aria-label={t("timeline")} data-event-timeline>
          <ol className={styles.timeline}>
            {groups.map(({ id, label, rows }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className={styles.timeStop}
                  aria-label={t("timelineWeek", {
                    week: label,
                    count: rows.length,
                    number: String(rows.length),
                  })}
                >
                  <span>{label}</span>
                  <span className={styles.dots} aria-hidden="true">
                    {rows.slice(0, 12).map(({ id: taskId }) => (
                      <span key={taskId} />
                    ))}
                    {rows.length > 12 && <bdi>+{rows.length - 12}</bdi>}
                  </span>
                </a>
              </li>
            ))}
          </ol>
        </nav>
      )}
      {groups.map(({ week, id, label, rows }) => (
        <section
          id={id}
          tabIndex={-1}
          aria-label={label}
          data-event-week={week}
          key={id}
        >
          <SectionHeader title={label} count={rows.length} />
          {renderTasks(rows)}
        </section>
      ))}
      {undated.length > 0 && (
        <section aria-label={t("undated")}>
          <SectionHeader title={t("undated")} count={undated.length} />
          {renderTasks(undated)}
        </section>
      )}
    </>
  );
}

export function EventPlanDrafts({
  actorId,
  projectId,
  event,
  editable,
  online,
  owners,
}: {
  actorId: string;
  projectId: string;
  event: boolean;
  editable: boolean;
  online: boolean;
  owners: readonly ProjectPerson[];
}) {
  const t = useTranslations("EventPlan");
  const common = useTranslations("Projects");
  const locale = useLocale();
  const name = usePersonName();
  const query = useProjectEventPlan(actorId, projectId, online);
  const assign = useAssignEventStep(actorId, projectId);
  const [collapsed, setCollapsed] = useState(true);
  const [chosen, setChosen] = useState<EventPlan["items"][number] | null>(null);
  const [ownerId, setOwnerId] = useState("");
  const [failed, setFailed] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const plan = hidesCachedProjectContent(query.error) ? undefined : query.data;
  const items = plan?.items ?? [];
  const canAssign =
    online && !query.isError && editable && plan?.canAssign === true;
  const loading = event && online && query.isPending;
  const loadFailed = online && query.isError;

  async function submit(formEvent: FormEvent) {
    formEvent.preventDefault();
    if (!chosen || !ownerId || !canAssign || assign.isPending || !online)
      return;
    setFailed(false);
    try {
      await assign.mutateAsync({ stepId: chosen.id, ownerId });
      setChosen(null);
    } catch {
      setFailed(true);
    }
  }

  if (!chosen && items.length === 0 && !loading && !loadFailed) return null;
  return (
    <>
      {loading && <Skeleton kind="row" label={t("loadingDrafts")} />}
      {loadFailed && (
        <div className={styles.problem} role="alert">
          <p>{t(items.length > 0 ? "draftsRefreshFailed" : "draftsFailed")}</p>
          <Button
            variant="ghost"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {items.length > 0 && (
        <section
          id="event-plan-drafts"
          tabIndex={-1}
          aria-label={t("drafts")}
          className={styles.drafts}
        >
          <SectionHeader
            title={t("drafts")}
            count={items.length}
            collapsed={collapsed}
            onToggle={() => setCollapsed(!collapsed)}
          />
          {!collapsed && (
            <ul className={styles.rows}>
              {items.map((step) => (
                <li
                  data-event-plan-draft={step.id}
                  key={step.id}
                  className={styles.draftRow}
                >
                  {canAssign ? (
                    <button
                      type="button"
                      className={styles.stepButton}
                      aria-label={t("assignNamedStep", { title: step.title })}
                      onClick={(event) => {
                        trigger.current = event.currentTarget;
                        setChosen(step);
                        setOwnerId("");
                        setFailed(false);
                      }}
                    >
                      <bdi dir="auto">{step.title}</bdi>
                    </button>
                  ) : (
                    <bdi dir="auto">{step.title}</bdi>
                  )}
                  <time className={styles.muted} dateTime={step.dueDate}>
                    {formatDate(step.dueDate, locale, { dateStyle: "medium" })}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <Sheet
        trigger={<span hidden />}
        open={Boolean(chosen)}
        title={t("assignStep")}
        description={chosen && <bdi dir="auto">{chosen.title}</bdi>}
        closeLabel={common("close")}
        onOpenChange={(open) => {
          if (!open && !assign.isPending) setChosen(null);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const next = trigger.current?.isConnected
            ? trigger.current
            : (document.querySelector<HTMLElement>(
                "#event-plan-drafts h2 button",
              ) ?? document.getElementById("projects-heading"));
          next?.focus({ preventScroll: true });
        }}
      >
        <form
          className={styles.fields}
          aria-busy={assign.isPending}
          onSubmit={(event) => void submit(event)}
        >
          <Field id="event-step-owner" label={t("owner")}>
            <Select
              id="event-step-owner"
              value={ownerId}
              onValueChange={setOwnerId}
              options={owners.map((person) => ({
                value: person.id,
                label: name(person),
              }))}
              placeholder={t("chooseOwner")}
              disabled={!online || assign.isPending || !canAssign}
            />
          </Field>
          {failed && (
            <p className={styles.muted} role="alert">
              {t("assignmentFailed")}
            </p>
          )}
          {!online && (
            <p className={styles.muted} role="status">
              {common("offline")}
            </p>
          )}
          <div className={styles.actions}>
            <Button
              variant="ghost"
              disabled={assign.isPending}
              onClick={() => setChosen(null)}
            >
              {common("cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={assign.isPending}
              disabled={!ownerId || !online || !canAssign}
            >
              {t("assign")}
            </Button>
          </div>
        </form>
      </Sheet>
    </>
  );
}
