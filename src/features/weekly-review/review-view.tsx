"use client";

import { CircleCheck, Maximize2, Minimize2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useCallback, useRef, useTransition, type ReactNode } from "react";
import { Button } from "../../components/ui/controls";
import type { Role } from "../../generated/prisma/client";
import {
  BUSINESS_TZ,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../lib/time";
import type { WeeklyReviewData } from "../../lib/weekly-review";
import { useCaptureControls } from "../capture/provider";
import { ProjectProgress, usePersonName } from "../projects/project-controls";
import { useWeeklyReview } from "./data";
import {
  ReviewPresentation,
  type WeeklyReviewStep,
} from "./review-presentation";
import styles from "./review-view.module.css";

type ReviewTask = Pick<
  WeeklyReviewData["completed"][number],
  "id" | "owner" | "title"
>;

function ReviewTitle({
  title,
  href,
  presenting,
}: {
  title: string;
  href: string;
  presenting: boolean;
}) {
  return presenting ? (
    <span dir="auto">{title}</span>
  ) : (
    <Link dir="auto" href={href}>
      {title}
    </Link>
  );
}

export function WeeklyReviewView({
  actorId,
  actorRole,
  initialData,
  presenting = false,
}: {
  actorId: string;
  actorRole: Role;
  initialData?: WeeklyReviewData;
  presenting?: boolean;
}) {
  const t = useTranslations("WeeklyReview");
  const errors = useTranslations("TaskErrors");
  const locale = useLocale();
  const formatter = useFormatter();
  const name = usePersonName();
  const router = useRouter();
  const { online } = useCaptureControls();
  const query = useWeeklyReview({
    actorId,
    actorRole,
    presenting,
    initialData,
  });
  const data = query.data;
  const [checkingSession, refreshSession] = useTransition();
  const presentationLink = useRef<HTMLAnchorElement>(null);
  const refreshing = query.isFetching || checkingSession;

  const preserveRetryFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement !== button) return;
      // Wait for the notice to leave the DOM and honor any focus moved in the same update.
      queueMicrotask(() => {
        if (!button.isConnected && document.activeElement === document.body)
          presentationLink.current?.focus();
      });
    };
  }, []);

  function retry() {
    if (refreshing || !online) return;
    void query.refetch().then(({ isSuccess, data }) => {
      if (isSuccess && data === null) refreshSession(() => router.refresh());
    });
  }

  function readNotice(message: string) {
    return (
      <div aria-busy={refreshing || undefined} className={styles.error}>
        <p role="alert">{message}</p>
        <Button
          aria-disabled={refreshing || !online || undefined}
          onClick={retry}
          ref={preserveRetryFocus}
        >
          {t(refreshing ? "loading" : "retry")}
        </Button>
      </div>
    );
  }

  const date = (day: string) =>
    formatter.dateTime(calendarDateToStorage(day), {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
      numberingSystem: "latn",
    });

  function renderTaskGroups<T extends ReviewTask>(
    tasks: readonly T[],
    Heading: "h3" | "h4",
    secondary: (task: T) => ReactNode,
  ) {
    const owners = new Map<string, { owner: T["owner"]; tasks: T[] }>();
    for (const task of tasks) {
      const group = owners.get(task.owner.id);
      if (group) group.tasks.push(task);
      else owners.set(task.owner.id, { owner: task.owner, tasks: [task] });
    }
    const groups = [...owners.values()].sort((left, right) =>
      name(left.owner).localeCompare(name(right.owner), locale),
    );
    return (
      <div className={styles.personGroups}>
        {groups.map(({ owner, tasks }) => (
          <section className={styles.personGroup} key={owner.id}>
            <Heading>
              <bdi>{name(owner)}</bdi>
            </Heading>
            <ul className={styles.list}>
              {tasks.map((task) => (
                <li className={styles.row} key={task.id}>
                  <div className={styles.rowHeading}>
                    <ReviewTitle
                      title={task.title}
                      href={`/tasks/${encodeURIComponent(task.id)}`}
                      presenting={presenting}
                    />
                    {secondary(task)}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  function renderStep(step: WeeklyReviewStep) {
    if (!data)
      return readNotice(
        data === null ? errors("unauthenticated") : t("unavailable"),
      );

    if (step === "done" && data.completed.length) {
      return (
        <div className={styles.sectionContent}>
          <p className={styles.summary}>
            {t("completedTotal", {
              count: data.completed.length,
              number: String(data.completed.length),
            })}
          </p>
          {renderTaskGroups(
            data.completed,
            "h3",
            ({ project }) =>
              project && <small dir="auto">{project.name}</small>,
          )}
        </div>
      );
    }

    if (step === "blocked" && data.blocked.length) {
      return (
        <ul className={styles.list}>
          {data.blocked.map((task) => (
            <li className={styles.row} key={task.id}>
              <div className={styles.rowHeading}>
                <ReviewTitle
                  title={task.title}
                  href={`/tasks/${encodeURIComponent(task.id)}`}
                  presenting={presenting}
                />
                <small>
                  <bdi>{name(task.owner)}</bdi>
                </small>
              </div>
              {task.blockedReason && <p dir="auto">{task.blockedReason}</p>}
            </li>
          ))}
        </ul>
      );
    }

    if (
      step === "comingUp" &&
      (data.events.length || data.dueThisWeek.length)
    ) {
      return (
        <div className={styles.sectionContent}>
          {data.events.length > 0 && (
            <ul className={styles.list}>
              {data.events.map((event) => (
                <li className={styles.row} key={event.id}>
                  <div className={styles.rowHeading}>
                    <ReviewTitle
                      title={event.name}
                      href={`/projects/${encodeURIComponent(event.id)}`}
                      presenting={presenting}
                    />
                    <small>
                      <time dateTime={event.date}>{date(event.date)}</time>
                    </small>
                  </div>
                  <ProjectProgress
                    project={{
                      metrics: {
                        ...event.progress,
                        progress: event.progress.total
                          ? event.progress.done / event.progress.total
                          : 0,
                      },
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
          {data.dueThisWeek.length > 0 && (
            <section className={styles.sectionContent}>
              <h3 className={styles.summary}>{t("dueThisWeek")}</h3>
              {renderTaskGroups(data.dueThisWeek, "h4", ({ dueDate }) => (
                <small>
                  <time dateTime={dueDate}>{date(dueDate)}</time>
                </small>
              ))}
            </section>
          )}
        </div>
      );
    }

    if (step === "loadCheck" && data.review?.completedAt) {
      const completedDate = todayInBusinessTz(
        new Date(data.review.completedAt),
      );
      return (
        <p className={styles.reviewed}>
          <CircleCheck size={20} aria-hidden="true" />
          <time dateTime={completedDate}>
            {t("reviewCompleted", { date: date(completedDate) })}
          </time>
        </p>
      );
    }

    return null;
  }

  return (
    <ReviewPresentation
      isLoading={online && query.isLoading && !query.errorUpdatedAt}
      period={
        <div className={styles.presentationTools}>
          {data && (
            <div className={styles.periodDates}>
              <time dateTime={data.period.weekStart}>
                {t("weekOf", { date: date(data.period.weekStart) })}
              </time>
              <time dateTime={data.updatedAt}>
                {t("updatedAt", {
                  time: formatter.dateTime(new Date(data.updatedAt), {
                    timeZone: BUSINESS_TZ,
                    hour: "numeric",
                    minute: "2-digit",
                    numberingSystem: "latn",
                  }),
                })}
              </time>
            </div>
          )}
          {data && query.isRefetchError && readNotice(t("refreshUnavailable"))}
          <Link
            ref={presentationLink}
            className={styles.presentationLink}
            href={presenting ? "/review" : "/review/present"}
          >
            {presenting ? (
              <Minimize2 size={18} aria-hidden="true" />
            ) : (
              <Maximize2 size={18} aria-hidden="true" />
            )}
            {t(presenting ? "exitPresentation" : "present")}
          </Link>
        </div>
      }
      renderStep={renderStep}
    />
  );
}
