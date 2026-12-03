"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { CompletionChart } from "../../components/charts/overview-charts";
import { DirectionalIcon } from "../../components/directional-icon";
import { Skeleton, StatTile } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import {
  personalStatsActorHeader,
  personalStatsSchema,
  type PersonalStatsData,
} from "../../lib/personal-stats";
import { BUSINESS_TZ } from "../../lib/time";
import { useCaptureControls } from "../capture/provider";
import { taskApiError } from "../my-day/data";
import styles from "./personal-stats-screen.module.css";

function usePersonalStats(
  actorId: string,
  subjectId: string,
  online: boolean,
  initialData?: PersonalStatsData,
) {
  return useQuery({
    queryKey: ["personal-stats", actorId, subjectId],
    enabled: online,
    gcTime: 0,
    initialData,
    refetchOnMount: "always",
    refetchInterval: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `/api/stats/${encodeURIComponent(subjectId)}`,
        {
          cache: "no-store",
          headers: { [personalStatsActorHeader]: actorId },
          signal,
        },
      );
      if ([401, 403, 404].includes(response.status)) return null;
      if (!response.ok) throw await taskApiError(response);
      const result = personalStatsSchema.parse(await response.json());
      return result.actorId === actorId && result.subject.id === subjectId
        ? result
        : null;
    },
  });
}

const statOrder = ["done", "onTime", "duration", "rollovers"] as const;

function PersonalStatsTiles({
  metrics,
}: {
  metrics: PersonalStatsData["metrics"];
}) {
  const locale = useLocale();
  const t = useTranslations("PersonalStats");
  const number = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
    numberingSystem: "latn",
  });
  const percent = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
    numberingSystem: "latn",
    style: "percent",
  });
  const { onTime, averageWorkingDays, tasksRolledOverMoreThanOnce } = metrics;
  const values = {
    done: number.format(metrics.doneThisWeek),
    onTime: onTime.rate === null ? t("noValue") : percent.format(onTime.rate),
    duration:
      averageWorkingDays === null
        ? t("noValue")
        : number.format(averageWorkingDays),
    rollovers: number.format(metrics.rolloversThisMonth),
  };
  const details = {
    done: t("finishedThisMonth", {
      count: number.format(metrics.doneThisMonth),
    }),
    onTime: t(onTime.rate === null ? "noOnTime" : "fourWeeks"),
    duration: t(averageWorkingDays === null ? "noDuration" : "workingDays"),
    rollovers: t("repeatedRollovers", {
      count: tasksRolledOverMoreThanOnce,
      number: number.format(tasksRolledOverMoreThanOnce),
    }),
  };

  return (
    <div className={styles.tiles}>
      {statOrder.map((stat) => (
        <div className={styles.tile} data-personal-stat={stat} key={stat}>
          <StatTile
            label={t(`tiles.${stat}`)}
            value={values[stat]}
            delta={details[stat]}
          />
        </div>
      ))}
    </div>
  );
}

export function PersonalStatsScreen({
  actorId,
  subjectId,
  initialData,
}: {
  actorId: string;
  subjectId: string;
  initialData?: PersonalStatsData;
}) {
  const locale = useLocale();
  const t = useTranslations("PersonalStats");
  const { online } = useCaptureControls();
  const initial =
    initialData?.actorId === actorId && initialData.subject.id === subjectId
      ? initialData
      : undefined;
  const query = usePersonalStats(actorId, subjectId, online, initial);
  const data =
    online && !query.isError
      ? query.isFetchedAfterMount
        ? query.data
        : initial
      : undefined;
  const own = actorId === subjectId;
  const name =
    data &&
    (locale === "ar" && data.subject.nameAr?.trim()
      ? data.subject.nameAr
      : data.subject.nameEn);
  const updated =
    data &&
    new Intl.DateTimeFormat(locale, {
      numberingSystem: "latn",
      timeStyle: "short",
      timeZone: BUSINESS_TZ,
    }).format(new Date(data.updatedAt));

  return (
    <section
      className={styles.screen}
      aria-labelledby="personal-stats-heading"
      data-personal-stats
    >
      {!own && (
        <Link
          href={`/team/${encodeURIComponent(subjectId)}`}
          prefetch={false}
          className={styles.back}
        >
          <DirectionalIcon name="chevron-left" size={16} aria-hidden="true" />
          {t("backToPerson")}
        </Link>
      )}
      <header className={styles.header}>
        <h1 id="personal-stats-heading">
          {own
            ? t("title")
            : name
              ? t.rich("personTitle", {
                  name,
                  person: (label) => <bdi dir="auto">{label}</bdi>,
                })
              : t("heading")}
        </h1>
        {data && updated && (
          <time className={styles.notice} dateTime={data.updatedAt}>
            {t("updated", { time: updated })}
          </time>
        )}
      </header>
      {!online && (
        <p className={styles.notice} role="status">
          {t("offline")}
        </p>
      )}
      {online && query.isError && (
        <div className={styles.error}>
          <p className={styles.notice} role="alert">
            {t("unavailable")}
          </p>
          <Button
            variant="secondary"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {data === null && (
        <p className={styles.notice} role="status">
          {t("noAccess")}
        </p>
      )}
      {online && !query.isError && data === undefined && (
        <div className={styles.tiles}>
          {statOrder.map((stat) => (
            <Skeleton key={stat} kind="tile" label={t("loading")} />
          ))}
        </div>
      )}
      {data && (
        <>
          <PersonalStatsTiles metrics={data.metrics} />
          <CompletionChart weeks={data.metrics.completedByWeek} />
        </>
      )}
    </section>
  );
}
