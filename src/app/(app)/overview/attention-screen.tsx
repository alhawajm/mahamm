"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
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
import { useCaptureControls } from "../../../features/capture/provider";
import { usePersonName } from "../../../features/projects/project-controls";
import type {
  OverviewAttentionData,
  OverviewAttentionTask,
} from "../../../lib/overview-attention";
import { useOverviewAttention } from "./attention-data";
import styles from "./attention-screen.module.css";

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
}: {
  tasks: readonly OverviewAttentionTask[];
  renderActions?: (task: OverviewAttentionTask) => ReactNode;
}) {
  const t = useTranslations("Overview");
  const name = usePersonName();
  if (!tasks.length) return <p className={styles.notice}>{t("empty")}</p>;

  return (
    <ul className={styles.list}>
      {tasks.map((task) => (
        <li className={styles.row} data-overview-task={task.id} key={task.id}>
          <div className={styles.task}>
            <Link
              className={styles.taskLink}
              href={`/tasks/${encodeURIComponent(task.id)}`}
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
    </ul>
  );
}

export function OverviewAttentionScreen({
  actorId,
  renderActions,
}: {
  actorId: string;
  renderActions?: (
    task: OverviewAttentionTask,
    data: OverviewAttentionData,
    focusHeading: () => void,
  ) => ReactNode;
}) {
  const t = useTranslations("Overview");
  const shell = useTranslations("Shell");
  const { online } = useCaptureControls();
  const query = useOverviewAttention(actorId, online);
  const data =
    online && !query.isError && query.isFetchedAfterMount
      ? query.data
      : undefined;
  const loading = online && !query.isError && data === undefined;
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useCallback(() => heading.current?.focus(), []);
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

  return (
    <div className={styles.overview}>
      <h1>{shell("overview")}</h1>
      <section
        className={styles.attention}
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
            renderActions={
              renderActions
                ? (task) => renderActions(task, data, focusHeading)
                : undefined
            }
          />
        )}
      </section>
    </div>
  );
}
