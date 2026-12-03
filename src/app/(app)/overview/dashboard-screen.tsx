"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import {
  CompletionChart,
  WorkloadChart,
} from "../../../components/charts/overview-charts";
import { Skeleton, StatTile } from "../../../components/ui/content";
import { Button } from "../../../components/ui/controls";
import { Sheet } from "../../../components/ui/overlays";
import { useCaptureControls } from "../../../features/capture/provider";
import { formatDate } from "../../../features/my-day/task-row";
import {
  ProjectProgress,
  usePersonName,
} from "../../../features/projects/project-controls";
import type {
  OverviewDashboardData,
  OverviewTile,
} from "../../../lib/overview-dashboard";
import { BUSINESS_TZ, calendarDateToStorage } from "../../../lib/time";
import { weeklySummaryPath } from "../../../lib/weekly-summary";
import { OverviewAttentionSection } from "./attention-screen";
import { useOverviewDashboard, useOverviewTile } from "./dashboard-data";
import styles from "./dashboard-screen.module.css";

const tileOrder = ["done", "onTime", "late", "blocked"] as const;
const dayMs = 86_400_000;

function businessInstant(instant: string, locale: string, timeOnly = false) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: BUSINESS_TZ,
    numberingSystem: "latn",
    timeStyle: "short",
    dateStyle: timeOnly ? undefined : "medium",
  }).format(new Date(instant));
}

function OverviewTiles({
  tiles,
  open,
}: {
  tiles: OverviewDashboardData["tiles"];
  open(tile: OverviewTile, trigger: HTMLButtonElement): void;
}) {
  const locale = useLocale();
  const t = useTranslations("OverviewDashboard");
  const format = new Intl.NumberFormat(locale, {
    numberingSystem: "latn",
    maximumFractionDigits: 1,
  });
  const percent = new Intl.NumberFormat(locale, {
    numberingSystem: "latn",
    style: "percent",
    maximumFractionDigits: 0,
  });
  const difference = tiles.doneThisWeek - tiles.priorFourWeekAverage;
  const values = {
    done: format.format(tiles.doneThisWeek),
    onTime:
      tiles.onTime.rate === null
        ? t("noRate")
        : percent.format(tiles.onTime.rate),
    late: format.format(tiles.lateNow),
    blocked: format.format(tiles.blockedNow),
  };
  const details = {
    done: t("comparison", {
      average: format.format(tiles.priorFourWeekAverage),
    }),
    onTime: t("context.onTime"),
    late: t("context.late"),
    blocked: t("context.blocked"),
  };
  return (
    <div className={styles.tiles}>
      {tileOrder.map((tile) => (
        <div className={styles.tile} key={tile} data-overview-tile={tile}>
          <StatTile
            label={t(`tiles.${tile}`)}
            value={values[tile]}
            delta={details[tile]}
            trend={
              tile !== "done" || difference === 0
                ? "neutral"
                : difference > 0
                  ? "up"
                  : "down"
            }
            onClick={(event) => open(tile, event.currentTarget)}
          />
        </div>
      ))}
    </div>
  );
}

function TileDetail({
  actorId,
  tile,
  online,
  close,
  restoreFocus,
}: {
  actorId: string;
  tile: OverviewTile;
  online: boolean;
  close(): void;
  restoreFocus(event: Event): void;
}) {
  const locale = useLocale();
  const t = useTranslations("OverviewDashboard");
  const ui = useTranslations("Ui");
  const name = usePersonName();
  const result = useOverviewTile(actorId, tile, online);
  const snapshot =
    online && !result.isError && result.isFetchedAfterMount
      ? result.data
      : undefined;

  return (
    <Sheet
      trigger={null}
      open
      title={t(`tiles.${tile}`)}
      description={t(`details.${tile}`)}
      closeLabel={ui("close")}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      onCloseAutoFocus={restoreFocus}
    >
      {!online && (
        <p className={styles.notice} role="status">
          {t("offline")}
        </p>
      )}
      {online && result.isError && (
        <DashboardError
          retry={() => void result.refetch()}
          busy={result.isFetching}
        />
      )}
      {online && !result.isError && snapshot === undefined && (
        <Skeleton kind="row" label={t("loading")} />
      )}
      {snapshot === null && (
        <p className={styles.notice} role="alert">
          {t("noAccess")}
        </p>
      )}
      {snapshot?.tasks.length === 0 && (
        <p className={styles.notice}>{t("emptyTile")}</p>
      )}
      {snapshot && snapshot.tasks.length > 0 && (
        <ul className={styles.list}>
          {snapshot.tasks.map((task) => (
            <li key={task.id}>
              <Link
                className={styles.workLink}
                href={`/tasks/${encodeURIComponent(task.id)}`}
              >
                <bdi dir="auto">{task.title}</bdi>
              </Link>
              <div className={styles.meta}>
                <bdi dir="auto">{name(task.owner)}</bdi>
                {task.project && <bdi dir="auto">{task.project.name}</bdi>}
                {task.onTime && <span>{t(`deadline.${task.onTime}`)}</span>}
                {task.deadlineAt && task.onTime && (
                  <time dateTime={task.deadlineAt}>
                    {t("deadline.original", {
                      date: businessInstant(task.deadlineAt, locale),
                    })}
                  </time>
                )}
                {task.completedAt ? (
                  <time dateTime={task.completedAt}>
                    {t("completedDate", {
                      date: businessInstant(task.completedAt, locale),
                    })}
                  </time>
                ) : (
                  task.dueDate && (
                    <time dateTime={task.dueDate}>
                      {t("dueDate", {
                        date: formatDate(task.dueDate, locale, {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        }),
                      })}
                    </time>
                  )
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function DashboardError({ retry, busy }: { retry(): void; busy: boolean }) {
  const t = useTranslations("OverviewDashboard");
  return (
    <div className={styles.error}>
      <p role="alert">{t("unavailable")}</p>
      <Button variant="secondary" disabled={busy} onClick={retry}>
        {t("retry")}
      </Button>
    </div>
  );
}

function Projects({
  projects,
}: {
  projects: OverviewDashboardData["projects"];
}) {
  const t = useTranslations("OverviewDashboard");
  const projectText = useTranslations("Projects");
  return (
    <section
      className={styles.panel}
      aria-labelledby="overview-projects"
      data-overview-projects
    >
      <h2 id="overview-projects">{t("projects")}</h2>
      {projects.length === 0 ? (
        <p className={styles.notice}>{t("emptyProjects")}</p>
      ) : (
        <ul className={styles.list}>
          {projects.map((project) => {
            const { health } = project.metrics;
            const showReason = health.status !== "ON_TRACK";
            return (
              <li key={project.id}>
                <div className={styles.projectHeading}>
                  <Link
                    className={styles.workLink}
                    href={`/projects/${encodeURIComponent(project.id)}`}
                  >
                    <bdi dir="auto">{project.name}</bdi>
                  </Link>
                  <span className={styles.health} data-health={health.status}>
                    {projectText(`health.${health.status}`)}
                  </span>
                </div>
                {showReason && (
                  <p className={styles.notice}>
                    {projectText(`reason.${health.reason}`, {
                      count: health.count,
                    })}
                  </p>
                )}
                <ProjectProgress project={project} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function UpcomingEvents({
  events,
  today,
}: {
  events: OverviewDashboardData["upcomingEvents"];
  today: string;
}) {
  const locale = useLocale();
  const t = useTranslations("OverviewDashboard");
  const todayDate = calendarDateToStorage(today).getTime();
  return (
    <section
      className={styles.panel}
      aria-labelledby="overview-events"
      data-overview-events
    >
      <h2 id="overview-events">{t("events")}</h2>
      {events.length === 0 ? (
        <p className={styles.notice}>{t("emptyEvents")}</p>
      ) : (
        <ul className={styles.list}>
          {events.flatMap((event) => {
            if (!event.eventDate) return [];
            const days =
              (calendarDateToStorage(event.eventDate).getTime() - todayDate) /
              dayMs;
            return [
              <li key={event.id}>
                <Link
                  className={styles.workLink}
                  href={`/projects/${encodeURIComponent(event.id)}`}
                >
                  <bdi dir="auto">{event.name}</bdi>
                </Link>
                <div className={styles.meta}>
                  <time dateTime={event.eventDate}>
                    {formatDate(event.eventDate, locale, {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </time>
                  <span>
                    {t("eventCountdown", { days, number: String(days) })}
                  </span>
                </div>
                <ProjectProgress project={event} />
              </li>,
            ];
          })}
        </ul>
      )}
    </section>
  );
}

export function OverviewDashboardScreen({ actorId }: { actorId: string }) {
  const locale = useLocale();
  const t = useTranslations("OverviewDashboard");
  const shell = useTranslations("Shell");
  const summary = useTranslations("WeeklySummary");
  const { online } = useCaptureControls();
  const query = useOverviewDashboard(actorId, online);
  const [tile, setTile] = useState<OverviewTile | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const snapshot =
    online && !query.isError && query.isFetchedAfterMount
      ? query.data
      : undefined;

  return (
    <div className={styles.dashboard}>
      <header className={styles.heading}>
        <h1 ref={title} tabIndex={-1}>
          {shell("overview")}
        </h1>
        {snapshot && (
          <div className={styles.headingActions}>
            <time className={styles.updated} dateTime={snapshot.updatedAt}>
              {t("updated", {
                time: businessInstant(snapshot.updatedAt, locale, true),
              })}
            </time>
            <Link
              className={styles.workLink}
              href={weeklySummaryPath}
              prefetch={false}
            >
              {summary("title")}
            </Link>
          </div>
        )}
      </header>
      {!online && (
        <p className={styles.notice} role="status">
          {t("offline")}
        </p>
      )}
      {online && query.isError && (
        <DashboardError
          retry={() => void query.refetch()}
          busy={query.isFetching}
        />
      )}
      {snapshot === null && (
        <p className={styles.notice} role="alert">
          {t("noAccess")}
        </p>
      )}
      {online && !query.isError && snapshot === undefined && (
        <div className={styles.tiles}>
          {tileOrder.map((entry) => (
            <Skeleton key={entry} kind="tile" label={t("loading")} />
          ))}
        </div>
      )}
      {snapshot && (
        <OverviewTiles
          tiles={snapshot.tiles}
          open={(entry, trigger) => {
            opener.current = trigger;
            setTile(entry);
          }}
        />
      )}
      <OverviewAttentionSection
        actorId={actorId}
        supplemental={snapshot?.supplementalAttention ?? []}
      />
      {snapshot && (
        <div className={styles.sections}>
          <CompletionChart weeks={snapshot.completedByWeek} />
          <Projects projects={snapshot.projects} />
          <WorkloadChart
            people={snapshot.workload.people}
            limit={snapshot.workload.limit}
          />
          <UpcomingEvents
            events={snapshot.upcomingEvents}
            today={snapshot.today}
          />
        </div>
      )}
      {tile && (
        <TileDetail
          actorId={actorId}
          tile={tile}
          online={online}
          close={() => setTile(null)}
          restoreFocus={(event) => {
            event.preventDefault();
            const target = opener.current?.isConnected
              ? opener.current
              : title.current;
            target?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}
