"use client";

import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";
import { Skeleton, StatTile } from "../../../../components/ui/content";
import { Button } from "../../../../components/ui/controls";
import { useCaptureControls } from "../../../../features/capture/provider";
import { formatDate } from "../../../../features/my-day/task-row";
import { BUSINESS_TZ } from "../../../../lib/time";
import type { WeeklySummary } from "../../../../lib/weekly-summary";
import styles from "../dashboard-screen.module.css";
import { useWeeklySummary } from "./summary-data";

type Report = NonNullable<WeeklySummary["report"]>;
type Metric = keyof Report["metrics"];

const metricOrder = ["done", "onTime", "late", "blocked"] as const;
const percentOptions = {
  numberingSystem: "latn",
  style: "percent",
  maximumFractionDigits: 0,
} as const;

function SummaryMetric({
  metric,
  result,
}: {
  metric: Metric;
  result: Report["metrics"][Metric];
}) {
  const t = useTranslations("WeeklySummary");
  const format = useFormatter();
  const { value, change } = result;
  const isRate = metric === "onTime";
  let label = t("metrics.noValue");
  let comparison = t("comparison.unavailable");
  let trend: "neutral" | "up" | "down" = "neutral";

  if (value === null) {
    comparison = t("metrics.noRate");
  } else {
    label = isRate
      ? format.number(value / 100, percentOptions)
      : format.number(value, { numberingSystem: "latn" });
    if (change === 0) {
      comparison = t("comparison.same");
    } else if (change !== null) {
      trend = change > 0 ? "up" : "down";
      const count = Math.abs(change);
      const number = format.number(count, { numberingSystem: "latn" });
      comparison = isRate
        ? t(`comparison.rate.${trend}`, { count, number })
        : t(`comparison.${trend}`, { number });
    }
  }

  return (
    <div className={styles.tile} data-weekly-summary-metric={metric}>
      <StatTile
        label={t(`metrics.${metric}`)}
        value={label}
        delta={comparison}
        trend={trend}
      />
    </div>
  );
}

type ReportRow = {
  id: string;
  name: string;
  href: string;
  details: ReactNode;
};

function SummarySection({
  section,
  rows,
}: {
  section: "attention" | "decisions" | "events" | "highlights";
  rows: ReportRow[];
}) {
  const t = useTranslations("WeeklySummary");
  const headingId = `weekly-summary-${section}`;
  return (
    <section aria-labelledby={headingId} className={styles.panel}>
      <h2 id={headingId}>{t(`sections.${section}`)}</h2>
      {rows.length === 0 ? (
        <p className={styles.notice}>{t(`empty.${section}`)}</p>
      ) : (
        <ul className={styles.list}>
          {rows.map(({ id, name, href, details }) => (
            <li key={id}>
              <Link className={styles.workLink} href={href} prefetch={false}>
                <bdi dir="auto">{name}</bdi>
              </Link>
              <div className={styles.meta}>{details}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SummaryContent({ report }: { report: Report }) {
  const locale = useLocale();
  const format = useFormatter();
  const t = useTranslations("WeeklySummary");
  const overview = useTranslations("Overview");
  const attention = useTranslations("OverviewDashboard.reasons");
  const project = useTranslations("Projects");

  const attentionRows = report.attention.map((row): ReportRow => {
    if (row.kind === "EVENT") {
      return {
        id: `event-${row.projectId}`,
        name: row.name,
        href: `/projects/${encodeURIComponent(row.projectId)}`,
        details: project(`health.${row.health}`),
      };
    }
    const number = format.number(row.count, { numberingSystem: "latn" });
    if (row.kind === "WORKLOAD") {
      return {
        id: `workload-${row.ownerId}`,
        name: locale === "ar" && row.nameAr?.trim() ? row.nameAr : row.nameEn,
        href: `/team/${encodeURIComponent(row.ownerId)}`,
        details: attention("workload", { count: row.count, number }),
      };
    }
    const reason = {
      ESCALATED: () => overview("daysLate", { days: row.count, number }),
      ROLLOVER: () => attention("rollover", { count: row.count, number }),
      BLOCKED: () => attention("blocked", { days: row.count, number }),
    };
    return {
      id: `${row.kind}-${row.taskId}`,
      name: row.title,
      href: `/tasks/${encodeURIComponent(row.taskId)}`,
      details: reason[row.kind](),
    };
  });

  return (
    <>
      <div className={styles.tiles}>
        {metricOrder.map((metric) => (
          <SummaryMetric
            key={metric}
            metric={metric}
            result={report.metrics[metric]}
          />
        ))}
      </div>
      <SummarySection section="attention" rows={attentionRows} />
      {report.decisions && (
        <SummarySection
          section="decisions"
          rows={report.decisions.map(({ id, taskId, title, action }) => ({
            id,
            name: title,
            href: `/tasks/${encodeURIComponent(taskId)}`,
            details: t(`actions.${action}`),
          }))}
        />
      )}
      <div className={styles.sections}>
        <SummarySection
          section="events"
          rows={report.events.map(({ id, name, date, progress, health }) => ({
            id,
            name,
            href: `/projects/${encodeURIComponent(id)}`,
            details: (
              <>
                <time dateTime={date}>
                  {formatDate(date, locale, { dateStyle: "medium" })}
                </time>
                <span className={styles.health} data-health={health}>
                  {project(`health.${health}`)}
                </span>
                <div className={styles.summaryProgress}>
                  <progress
                    aria-label={project("progressLabel")}
                    max={100}
                    value={Math.round(progress * 100)}
                  />
                  <span aria-hidden="true">
                    {t("eventProgress", {
                      progress: format.number(progress, percentOptions),
                    })}
                  </span>
                </div>
              </>
            ),
          }))}
        />
        <SummarySection
          section="highlights"
          rows={report.highlights.map(({ id, name, done }) => ({
            id,
            name,
            href: `/projects/${encodeURIComponent(id)}`,
            details: t("completed", {
              count: done,
              number: format.number(done, { numberingSystem: "latn" }),
            }),
          }))}
        />
      </div>
    </>
  );
}

export function WeeklySummaryScreen({
  actorId,
  weekStart,
}: {
  actorId: string;
  weekStart: string | null;
}) {
  const t = useTranslations("WeeklySummary");
  const locale = useLocale();
  const format = useFormatter();
  const { online } = useCaptureControls();
  const query = useWeeklySummary(actorId, weekStart, online);
  const title = useRef<HTMLHeadingElement>(null);
  const snapshot =
    online && !query.isError && query.isFetchedAfterMount
      ? query.data
      : undefined;
  const report = snapshot?.report;

  useEffect(() => {
    title.current?.focus();
  }, [weekStart]);

  return (
    <article
      aria-labelledby="weekly-summary-title"
      className={styles.dashboard}
      data-weekly-summary
    >
      <header className={styles.heading}>
        <div>
          <h1 id="weekly-summary-title" ref={title} tabIndex={-1}>
            {t("title")}
          </h1>
          {report && (
            <p className={styles.meta}>
              <span>
                {t("period", {
                  from: formatDate(report.from, locale, {
                    dateStyle: "medium",
                  }),
                  through: formatDate(report.through, locale, {
                    dateStyle: "medium",
                  }),
                })}
              </span>
              <time dateTime={report.publishedAt}>
                {t("published", {
                  date: format.dateTime(new Date(report.publishedAt), {
                    dateStyle: "medium",
                    timeZone: BUSINESS_TZ,
                    numberingSystem: "latn",
                  }),
                })}
              </time>
            </p>
          )}
        </div>
        <Link className={styles.workLink} href="/overview" prefetch={false}>
          {t("openOverview")}
        </Link>
      </header>
      {!online && (
        <p className={styles.notice} role="status">
          {t("offline")}
        </p>
      )}
      {online && query.isError && (
        <div className={styles.error}>
          <p role="alert">{t("unavailable")}</p>
          <Button
            variant="secondary"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {online && !query.isError && snapshot === undefined && (
        <div className={styles.tiles}>
          {metricOrder.map((metric) => (
            <Skeleton key={metric} kind="tile" label={t("loading")} />
          ))}
        </div>
      )}
      {snapshot === null && (
        <p className={styles.notice} role="alert">
          {t("noAccess")}
        </p>
      )}
      {snapshot && !report && (
        <p className={styles.notice} role="status">
          {t(weekStart ? "pendingWeek" : "pending")}
        </p>
      )}
      {report && <SummaryContent report={report} />}
    </article>
  );
}
