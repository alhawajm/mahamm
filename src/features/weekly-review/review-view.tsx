"use client";

import { Maximize2, Minimize2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { Button } from "../../components/ui/controls";
import { calendarDateToStorage } from "../../lib/time";
import type { readWeeklyReview } from "../../server/services/weekly-review";
import { ProjectProgress, usePersonName } from "../projects/project-controls";
import {
  ReviewPresentation,
  type WeeklyReviewStep,
} from "./review-presentation";
import styles from "./review-view.module.css";

type WeeklyReviewData = Awaited<ReturnType<typeof readWeeklyReview>>;
type CompletedWork = WeeklyReviewData["completed"][number];

export function WeeklyReviewView({
  data,
  presenting = false,
}: {
  data?: WeeklyReviewData;
  presenting?: boolean;
}) {
  const t = useTranslations("WeeklyReview");
  const locale = useLocale();
  const formatter = useFormatter();
  const name = usePersonName();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();

  const date = (day: string) =>
    formatter.dateTime(calendarDateToStorage(day), {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
      numberingSystem: "latn",
    });

  function renderStep(step: WeeklyReviewStep) {
    if (!data) {
      return (
        <div className={styles.error}>
          <p role="alert">{t("unavailable")}</p>
          <Button onClick={() => startRefresh(() => router.refresh())}>
            {t("retry")}
          </Button>
        </div>
      );
    }

    if (step === "done" && data.completed.length) {
      const owners = new Map<string, CompletedWork[]>();
      for (const task of data.completed) {
        const group = owners.get(task.owner.id);
        if (group) group.push(task);
        else owners.set(task.owner.id, [task]);
      }
      const groups = [...owners.values()].sort(([left], [right]) =>
        name(left.owner).localeCompare(name(right.owner), locale),
      );

      return (
        <div className={styles.sectionContent}>
          <p className={styles.summary}>
            {t("completedTotal", {
              count: data.completed.length,
              number: String(data.completed.length),
            })}
          </p>
          <div className={styles.completedGroups}>
            {groups.map((tasks) => (
              <section
                className={styles.completedGroup}
                key={tasks[0].owner.id}
              >
                <h3>
                  <bdi>{name(tasks[0].owner)}</bdi>
                </h3>
                <ul className={styles.list}>
                  {tasks.map((task) => (
                    <li className={styles.row} key={task.id}>
                      <Link
                        dir="auto"
                        href={`/tasks/${encodeURIComponent(task.id)}`}
                      >
                        {task.title}
                      </Link>
                      {task.project && (
                        <small dir="auto">{task.project.name}</small>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      );
    }

    if (step === "blocked" && data.blocked.length) {
      return (
        <ul className={styles.list}>
          {data.blocked.map((task) => (
            <li className={styles.row} key={task.id}>
              <div className={styles.rowHeading}>
                <Link dir="auto" href={`/tasks/${encodeURIComponent(task.id)}`}>
                  {task.title}
                </Link>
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

    if (step === "comingUp" && data.events.length) {
      return (
        <ul className={styles.list}>
          {data.events.map((event) => (
            <li className={styles.row} key={event.id}>
              <div className={styles.rowHeading}>
                <Link
                  dir="auto"
                  href={`/projects/${encodeURIComponent(event.id)}`}
                >
                  {event.name}
                </Link>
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
      );
    }

    return null;
  }

  return (
    <ReviewPresentation
      isLoading={refreshing}
      period={
        <div className={styles.presentationTools}>
          {data && (
            <time dateTime={data.period.weekStart}>
              {t("weekOf", { date: date(data.period.weekStart) })}
            </time>
          )}
          <Link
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
