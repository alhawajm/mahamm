"use client";

import { CalendarDays, ChevronDown, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { DirectionalIcon } from "../../components/directional-icon";
import { EmptyState, Skeleton, StatusGlyph } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import type { MyTaskListItem, MyTasks } from "../../lib/my-tasks";
import { BUSINESS_TZ } from "../../lib/time";
import { formatDate } from "../my-day/task-row";
import styles from "./my-tasks-screen.module.css";

const openStages = ["TODO", "IN_PROGRESS", "IN_REVIEW"] as const;
const closedStages = ["DONE", "DROPPED"] as const;
type Stage = MyTaskListItem["status"];

function TaskPreview({ task }: { task: MyTaskListItem }) {
  const t = useTranslations("MyTasks");
  const detail = useTranslations("TaskDetail");
  const projects = useTranslations("Projects");
  const locale = useLocale();
  const format = useFormatter();
  const metadataId = `my-task-metadata-${task.id}`;
  const reasonId = `my-task-reason-${task.id}`;
  const noteId = `my-task-note-${task.id}`;
  const { dueDate, dueTime, latestNote } = task;
  const reason = task.isBlocked ? task.blockedReason : null;
  const descriptions = [
    metadataId,
    reason ? reasonId : null,
    latestNote ? noteId : null,
  ]
    .filter(Boolean)
    .join(" ");
  const due = dueDate && (
    <time dateTime={dueDate}>
      {formatDate(dueDate, locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })}
    </time>
  );
  const author = latestNote?.author;

  return (
    <li data-task-id={task.id} className={styles.item}>
      <Link
        href={`/tasks/${encodeURIComponent(task.id)}`}
        prefetch={false}
        aria-describedby={descriptions}
        data-task-open=""
        className={styles.taskLink}
      >
        <bdi dir="auto">{task.title}</bdi>
      </Link>
      <div id={metadataId} className={styles.metadata}>
        {due && (
          <span className={styles.detail}>
            <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />
            <span>
              {dueTime
                ? t.rich("dueWithTime", {
                    date: () => due,
                    time: () => (
                      <time dateTime={dueTime} dir="ltr">
                        {dueTime}
                      </time>
                    ),
                  })
                : t.rich("due", { date: () => due })}
            </span>
          </span>
        )}
        {task.project && <bdi dir="auto">{task.project.name}</bdi>}
        {task.isPrivate && (
          <span className={styles.detail}>
            <LockKeyhole size={16} strokeWidth={1.75} aria-hidden="true" />
            {detail("private")}
          </span>
        )}
        {task.isBlocked && (
          <span className={styles.blocked}>{detail("blocked")}</span>
        )}
      </div>
      {reason && (
        <p id={reasonId} dir="auto" className={styles.reason}>
          {reason}
        </p>
      )}
      {latestNote && author && (
        <figure id={noteId} className={styles.note}>
          <figcaption className={styles.noteMeta}>
            <span className={styles.noteLabel}>{t("latestNote")}</span>
            <bdi dir="auto">
              {author.active
                ? locale === "ar"
                  ? author.nameAr || author.nameEn
                  : author.nameEn
                : projects("formerMember")}
            </bdi>
            <time dateTime={latestNote.createdAt}>
              {format.dateTime(new Date(latestNote.createdAt), {
                day: "numeric",
                month: "short",
                year: "numeric",
                calendar: "gregory",
                numberingSystem: "latn",
                timeZone: BUSINESS_TZ,
              })}
            </time>
          </figcaption>
          <blockquote dir="auto" className={styles.noteBody}>
            {latestNote.body}
          </blockquote>
        </figure>
      )}
    </li>
  );
}

function TaskStage({
  stage,
  tasks,
}: {
  stage: Stage;
  tasks: readonly MyTaskListItem[];
}) {
  const status = useTranslations("Ui.status");
  if (tasks.length === 0) return null;
  const heading = `my-tasks-stage-${stage}`;
  return (
    <section aria-labelledby={heading} className={styles.stage}>
      <h2 id={heading} className={styles.stageHeading}>
        <span aria-hidden="true">
          <StatusGlyph status={stage} label={status(stage)} />
        </span>
        {status(stage)}
      </h2>
      <ul className={styles.tasks} role="list">
        {tasks.map((task) => (
          <TaskPreview key={task.id} task={task} />
        ))}
      </ul>
    </section>
  );
}

function Stages({ tasks }: { tasks: readonly MyTaskListItem[] }) {
  const t = useTranslations("MyTasks");
  const byStage: Record<Stage, MyTaskListItem[]> = {
    TODO: [],
    IN_PROGRESS: [],
    IN_REVIEW: [],
    DONE: [],
    DROPPED: [],
  };
  for (const task of tasks) byStage[task.status].push(task);
  const hasOpenTasks = openStages.some((stage) => byStage[stage].length > 0);
  const closedCount = byStage.DONE.length + byStage.DROPPED.length;

  return (
    <div className={styles.stages}>
      {hasOpenTasks && (
        <div className={styles.openStages}>
          {openStages.map((stage) => (
            <TaskStage key={stage} stage={stage} tasks={byStage[stage]} />
          ))}
        </div>
      )}
      {closedCount > 0 && (
        <details className={styles.closed}>
          <summary className={styles.closedSummary}>
            {t("closed", { count: String(closedCount) })}
            <ChevronDown size={18} strokeWidth={1.75} aria-hidden="true" />
          </summary>
          <div className={styles.closedStages}>
            {closedStages.map((stage) => (
              <TaskStage key={stage} stage={stage} tasks={byStage[stage]} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

export function MyTasksScreen({
  data,
  isLoading,
  isError,
  isOffline,
  onRetry,
}: {
  data?: MyTasks;
  isLoading: boolean;
  isError: boolean;
  isOffline: boolean;
  onRetry(): void;
}) {
  const t = useTranslations("MyTasks");
  const pages = useTranslations("Pages");
  const day = useTranslations("MyDay");

  return (
    <div data-my-tasks="" className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.back}>
          <DirectionalIcon name="arrow-left" size={18} />
          {pages("myDay.title")}
        </Link>
        <h1>{day("allTasks")}</h1>
      </header>
      {isOffline ? (
        <p role="status" className={styles.message}>
          {t("offline")}
        </p>
      ) : isError ? (
        <div className={styles.message}>
          <p role="alert">{t("unavailable")}</p>
          <Button onClick={onRetry}>{t("retry")}</Button>
        </div>
      ) : isLoading ? (
        <div className={styles.message}>
          <Skeleton kind="row" label={t("loading")} />
        </div>
      ) : data?.tasks.length ? (
        <Stages tasks={data.tasks} />
      ) : (
        <div className={styles.empty}>
          <EmptyState
            headingLevel={2}
            title={t("emptyTitle")}
            description={t("emptyDescription")}
          />
        </div>
      )}
    </div>
  );
}
