"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { DirectionalIcon } from "../../components/directional-icon";
import { EmptyState, Skeleton, StatusGlyph } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { myDayKey } from "../../lib/my-day-key";
import {
  myRequestHref,
  myRequestsActorHeader,
  myRequestsSchema,
  type MyRequest,
} from "../../lib/my-requests";
import { useCaptureControls } from "../capture/provider";
import { taskApiError } from "../my-day/data";
import { formatDate, personName } from "../my-day/task-row";
import styles from "./my-requests-view.module.css";

function RequestRow({ request }: { request: MyRequest }) {
  const t = useTranslations("MyRequests");
  const taskStatus = useTranslations("Ui.status");
  const outcome = useTranslations("Inbox.outcome");
  const locale = useLocale();
  const { id, title, owner, dueDate, dueTime, project, state } = request;
  const taskState = state.kind === "task" ? state : null;
  const stage = state.kind === "task" ? state.status : state.outcome;
  const status =
    state.kind === "task" ? taskStatus(state.status) : outcome(state.outcome);
  const detailsId = `my-request-details-${id}`;
  const statusId = `my-request-status-${id}`;
  const date = dueDate && (
    <time dateTime={dueDate}>
      {formatDate(dueDate, locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })}
    </time>
  );

  return (
    <li
      className={styles.row}
      data-my-request=""
      data-task-id={id}
      data-my-request-state={stage}
    >
      <div className={styles.rowHeading}>
        <Link
          href={myRequestHref(request)}
          prefetch={false}
          aria-describedby={`${statusId} ${detailsId}`}
          className={styles.taskLink}
        >
          <bdi dir="auto">{title}</bdi>
        </Link>
        <span id={statusId} className={styles.status}>
          {taskState && (
            <span aria-hidden="true">
              <StatusGlyph status={taskState.status} label={status} />
            </span>
          )}
          {status}
          {taskState?.isBlocked && (
            <span className={styles.blocked}>{t("blocked")}</span>
          )}
        </span>
      </div>
      <div id={detailsId} className={styles.details}>
        <span>
          {t.rich("owner", {
            name: () => <bdi dir="auto">{personName(owner, locale)}</bdi>,
          })}
        </span>
        <span>
          {date
            ? dueTime
              ? t.rich("dueWithTime", {
                  date: () => date,
                  time: () => (
                    <time dateTime={dueTime} dir="ltr">
                      {dueTime}
                    </time>
                  ),
                })
              : t.rich("due", { date: () => date })
            : t("noDate")}
        </span>
        {project && <bdi dir="auto">{project.name}</bdi>}
      </div>
    </li>
  );
}

function RequestList({ actorId }: { actorId: string }) {
  const t = useTranslations("MyRequests");
  const query = useQuery({
    queryKey: [...myDayKey(actorId), "requests"],
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/my-day/requests", {
        cache: "no-store",
        headers: { [myRequestsActorHeader]: actorId },
        signal,
      });
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw await taskApiError(response);
      const data = myRequestsSchema.parse(await response.json());
      return data.actorId === actorId ? data : null;
    },
  });

  if (query.isError || query.data === null)
    return (
      <div className={styles.message}>
        <p role="alert">{t("unavailable")}</p>
        <Button onClick={() => void query.refetch()}>{t("retry")}</Button>
      </div>
    );
  if (!query.isFetchedAfterMount || !query.data)
    return (
      <div className={styles.message}>
        <Skeleton kind="row" label={t("loading")} />
      </div>
    );
  if (query.data.items.length === 0)
    return (
      <div className={styles.empty}>
        <EmptyState
          headingLevel={2}
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        />
      </div>
    );

  return (
    <ul className={styles.list} role="list">
      {query.data.items.map((request) => (
        <RequestRow key={request.id} request={request} />
      ))}
    </ul>
  );
}

export function MyRequestsView({ actorId }: { actorId: string }) {
  const t = useTranslations("MyRequests");
  const home = useTranslations("Home");
  const { online } = useCaptureControls();

  return (
    <div data-my-requests="" className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.back} prefetch={false}>
          <DirectionalIcon name="arrow-left" size={18} />
          {home("title")}
        </Link>
        <h1>{t("title")}</h1>
      </header>
      {online ? (
        <RequestList key={actorId} actorId={actorId} />
      ) : (
        <p role="status" className={styles.message}>
          {t("offline")}
        </p>
      )}
    </div>
  );
}
