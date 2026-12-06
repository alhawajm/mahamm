"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import {
  Avatar,
  Card,
  Skeleton,
  StatusPill,
} from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import type { Role } from "../../generated/prisma/client";
import {
  isTeamTaskOverdue,
  type TeamCard,
  type TeamCounts,
  type TeamDirectoryDto,
  type TeamNowTask,
  type TeamPerson,
  type TeamPersonDto,
  type TeamTask,
} from "../../lib/team";
import { BUSINESS_TZ, todayInBusinessTz } from "../../lib/time";
import { formatDate } from "../my-day/task-row";
import { useTeamDirectory, useTeamPerson } from "./data";
import styles from "./team-screen.module.css";

function displayName(
  person: { nameEn: string; nameAr: string | null },
  locale: string,
) {
  return locale === "ar"
    ? person.nameAr?.trim() || person.nameEn
    : person.nameEn;
}

function Since({ at, today }: { at: string; today: string }) {
  const locale = useLocale();
  const t = useTranslations("Team");
  const stamp = new Date(at);
  const earlier = todayInBusinessTz(stamp) !== today;
  const displayed = new Intl.DateTimeFormat(
    locale === "ar" ? "ar-BH" : "en-GB",
    {
      ...(earlier ? { day: "numeric", month: "short" } : {}),
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: BUSINESS_TZ,
      numberingSystem: "latn",
      calendar: "gregory",
    },
  ).format(stamp);
  return t.rich("since", {
    time: () => (
      <time data-team-since="" dateTime={at}>
        {displayed}
      </time>
    ),
  });
}

function PersonAvatar({ person }: { person: TeamPerson }) {
  const locale = useLocale();
  return (
    <span className={styles.avatar} aria-hidden="true">
      <Avatar name={displayName(person, locale)} userId={person.id} />
    </span>
  );
}

function Department({ department }: Pick<TeamPerson, "department">) {
  const locale = useLocale();
  return department ? (
    <bdi className={styles.department} dir="auto">
      {displayName(department, locale)}
    </bdi>
  ) : null;
}

function WorkCounts({ counts }: { counts: TeamCounts }) {
  const t = useTranslations("Team");
  const locale = useLocale();
  const number = new Intl.NumberFormat(locale, { numberingSystem: "latn" });
  const concerns = [
    counts.blocked
      ? t("blockedCount", { number: number.format(counts.blocked) })
      : null,
    counts.overdue
      ? t("overdueCount", { number: number.format(counts.overdue) })
      : null,
  ].filter(Boolean);
  return (
    <div className={styles.counts} data-team-counts="">
      <p>
        {counts.planned
          ? t("todayProgress", {
              done: number.format(counts.done),
              planned: number.format(counts.planned),
            })
          : t("noPlan")}
      </p>
      {concerns.length > 0 && (
        <p className={styles.concerns}>{concerns.join(" · ")}</p>
      )}
    </div>
  );
}

function TeamPersonCard({
  person,
  today,
}: {
  person: TeamCard;
  today: string;
}) {
  const t = useTranslations("Team");
  const locale = useLocale();
  return (
    <li data-team-card="" data-person-id={person.id}>
      <Card className={styles.card}>
        <div className={styles.cardHeader}>
          <PersonAvatar person={person} />
          <div className={styles.identity}>
            <h2>
              <Link
                href={`/team/${encodeURIComponent(person.id)}`}
                prefetch={false}
                className={styles.cardLink}
                data-team-person-open=""
              >
                <bdi dir="auto">{displayName(person, locale)}</bdi>
              </Link>
            </h2>
            <Department department={person.department} />
          </div>
          <DirectionalIcon name="chevron-right" size={16} />
        </div>
        <div className={styles.now}>
          <p className={styles.label}>{t("now")}</p>
          {person.inProgress.length ? (
            <ul className={styles.nowList}>
              {person.inProgress.map((task) => (
                <li key={task.id} data-task-id={task.id}>
                  <bdi dir="auto" className={styles.nowTitle}>
                    {task.title}
                  </bdi>
                  {task.since && (
                    <span className={styles.label}>
                      <Since at={task.since} today={today} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.nowEmpty}>{t("noCurrent")}</p>
          )}
        </div>
        {person.counts && <WorkCounts counts={person.counts} />}
      </Card>
    </li>
  );
}

function TeamSkeleton({ directory }: { directory: boolean }) {
  const t = useTranslations("Team");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 150);
    return () => clearTimeout(timer);
  }, []);
  if (!visible) return null;
  const label = t("loading");
  const kind = directory ? "tile" : "row";
  return (
    <div className={directory ? styles.grid : styles.sections}>
      <Skeleton kind={kind} label={label} />
      <div aria-hidden="true">
        <Skeleton kind={kind} label={label} />
      </div>
      <div aria-hidden="true">
        <Skeleton kind={kind} label={label} />
      </div>
    </div>
  );
}

function ReadNotice({
  online,
  failed,
  denied,
  loaded,
  refreshing,
  retry,
}: {
  online: boolean;
  failed: boolean;
  denied: boolean;
  loaded: boolean;
  refreshing: boolean;
  retry(): void;
}) {
  const t = useTranslations("Team");
  const messages = useTranslations("Pages");
  if (denied)
    return (
      <p className={styles.problem} role="alert">
        {t("unavailable")}
      </p>
    );
  if (!online)
    return (
      <p className={styles.notice} role="status">
        {t(loaded ? "offlineCached" : "offline")}
      </p>
    );
  if (failed)
    return (
      <div className={styles.readError}>
        <p className={styles.problem} role="alert">
          {t("loadError")}
        </p>
        <Button variant="secondary" onClick={retry} disabled={refreshing}>
          {messages("retry")}
        </Button>
      </div>
    );
  return null;
}

export function TeamDirectory({
  actorId,
  actorRole,
  initialData,
}: {
  actorId: string;
  actorRole: Role;
  initialData?: TeamDirectoryDto;
}) {
  const t = useTranslations("Team");
  const query = useTeamDirectory(actorId, actorRole, initialData);
  const { data, online, isError, isFetching } = query;
  return (
    <section
      className={styles.screen}
      aria-labelledby="team-heading"
      data-team-directory=""
    >
      <h1 className={styles.heading} id="team-heading">
        {t("title")}
      </h1>
      <ReadNotice
        online={online}
        failed={isError}
        denied={data === null}
        loaded={Boolean(data)}
        refreshing={isFetching}
        retry={() => void query.refetch()}
      />
      {data ? (
        data.people.length ? (
          <ul className={styles.grid}>
            {data.people.map((person) => (
              <TeamPersonCard
                key={person.id}
                person={person}
                today={data.today}
              />
            ))}
          </ul>
        ) : (
          <Card className={styles.empty}>{t("emptyTeam")}</Card>
        )
      ) : (
        data === undefined && online && !isError && <TeamSkeleton directory />
      )}
    </section>
  );
}

function PersonTask({
  task,
  today,
  now,
}: {
  task: TeamTask | TeamNowTask;
  today: string;
  now: string;
}) {
  const locale = useLocale();
  const t = useTranslations("MyDay");
  const ui = useTranslations("Ui.status");
  const dayPlan = useTranslations("DayPlan");
  const id = useId();
  const current = "since" in task;
  const completed = task.status === "DONE";
  const overdue = !current && isTeamTaskOverdue(task, today, new Date(now));
  const due = task.dueDate;
  const hasMeta = current
    ? Boolean(task.since || task.plannedToday || task.isBlocked)
    : Boolean(task.project || due || task.isBlocked);

  return (
    <li
      className={styles.taskRow}
      data-task-id={task.id}
      data-current={current || undefined}
      data-completed={completed || undefined}
    >
      <span className={styles.taskStatus} id={`${id}-status`}>
        <StatusPill status={task.status} label={ui(task.status)} />
      </span>
      <span className={styles.taskContent}>
        <Link
          href={`/tasks/${encodeURIComponent(task.id)}`}
          prefetch={false}
          className={styles.taskLink}
          data-task-open=""
          aria-describedby={
            hasMeta ? `${id}-status ${id}-meta` : `${id}-status`
          }
        >
          <bdi dir="auto" className={styles.taskTitle}>
            {task.title}
          </bdi>
        </Link>
        {hasMeta && (
          <span className={styles.taskMeta} id={`${id}-meta`}>
            {current ? (
              <>
                {task.since && (
                  <span>
                    <Since at={task.since} today={today} />
                  </span>
                )}
                {task.plannedToday && <span>{dayPlan("plannedToday")}</span>}
              </>
            ) : (
              <>
                {task.project && <bdi dir="auto">{task.project.name}</bdi>}
                {due && (
                  <span data-overdue={overdue || undefined}>
                    <time dateTime={due}>
                      {due === today
                        ? t("today")
                        : formatDate(due, locale, {
                            day: "numeric",
                            month: "short",
                          })}
                    </time>
                    {task.dueTime && (
                      <>
                        {" "}
                        · <bdi>{task.dueTime}</bdi>
                      </>
                    )}
                    {overdue && <> · {t("overdue")}</>}
                  </span>
                )}
              </>
            )}
            {task.isBlocked && (
              <span className={styles.concerns}>{t("blocked")}</span>
            )}
          </span>
        )}
        {current && (
          <span className={styles.working} aria-hidden="true">
            {ui("IN_PROGRESS")}
          </span>
        )}
      </span>
    </li>
  );
}

function PersonWork({ data }: { data: TeamPersonDto }) {
  const locale = useLocale();
  const t = useTranslations("Team");
  const stats = useTranslations("PersonalStats");
  const day = useTranslations("MyDay");
  const status = useTranslations("Ui.status");
  const name = displayName(data.person, locale);
  const sections = [
    {
      key: "in-progress",
      label: status("IN_PROGRESS"),
      tasks: data.inProgress,
    },
    { key: "today", label: day("today"), tasks: data.todayTasks },
    { key: "week", label: day("week"), tasks: data.weekTasks },
  ].filter(({ tasks }) => tasks.length > 0);
  return (
    <>
      <header className={styles.personHeader}>
        <PersonAvatar person={data.person} />
        <div className={styles.identity}>
          <h1 className={styles.heading} id="team-person-heading">
            <bdi dir="auto">{name}</bdi>
          </h1>
          <Department department={data.person.department} />
        </div>
        {data.canReadStats && (
          <Link
            href={
              data.actorId === data.person.id
                ? "/stats"
                : `/stats/${encodeURIComponent(data.person.id)}`
            }
            prefetch={false}
            className={styles.statsLink}
          >
            {stats("openPersonStats")}
          </Link>
        )}
      </header>
      {sections.length ? (
        <div className={styles.sections}>
          {sections.map(({ key, label, tasks }) => (
            <section
              key={key}
              data-team-section={key}
              aria-labelledby={`team-section-${key}`}
            >
              <h2 className={styles.sectionHeading} id={`team-section-${key}`}>
                {label}
              </h2>
              <ul className={styles.taskRows}>
                {tasks.map((task) => (
                  <PersonTask
                    key={task.id}
                    task={task}
                    today={data.today}
                    now={data.now}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <Card className={styles.empty}>{t("emptyWork")}</Card>
      )}
    </>
  );
}

export function TeamPersonScreen({
  actorId,
  actorRole,
  userId,
  initialData,
}: {
  actorId: string;
  actorRole: Role;
  userId: string;
  initialData?: TeamPersonDto;
}) {
  const t = useTranslations("Team");
  const query = useTeamPerson(actorId, actorRole, userId, initialData);
  const { data, online, isError, isFetching } = query;
  return (
    <section
      className={styles.screen}
      aria-labelledby="team-person-heading"
      data-team-person=""
    >
      <Link href="/team" className={styles.back}>
        <DirectionalIcon name="chevron-left" size={16} />
        {t("back")}
      </Link>
      {!data && (
        <h1 className={styles.heading} id="team-person-heading">
          {t("person")}
        </h1>
      )}
      <ReadNotice
        online={online}
        failed={isError}
        denied={data === null}
        loaded={Boolean(data)}
        refreshing={isFetching}
        retry={() => void query.refetch()}
      />
      {data ? (
        <PersonWork data={data} />
      ) : (
        data === undefined &&
        online &&
        !isError && <TeamSkeleton directory={false} />
      )}
    </section>
  );
}
