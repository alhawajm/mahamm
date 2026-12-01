"use client";

import { CircleCheck, Maximize2, Minimize2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  useCallback,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { Button } from "../../components/ui/controls";
import { useToast } from "../../components/ui/overlays";
import type { Role } from "../../generated/prisma/client";
import {
  BUSINESS_TZ,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../lib/time";
import type { WeeklyReviewData } from "../../lib/weekly-review";
import type { WeeklyReviewMutation } from "../../lib/weekly-review-decision";
import { useCaptureControls } from "../capture/provider";
import { MyDayApiError } from "../my-day/data";
import { ProjectProgress, usePersonName } from "../projects/project-controls";
import { useWeeklyReview, useWeeklyReviewWrite } from "./data";
import {
  ReviewDecisionSheet,
  availableHelpers,
  decisionActions,
  type ReviewEditor,
} from "./review-decision-sheet";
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
  id,
}: {
  title: string;
  href: string;
  presenting: boolean;
  id?: string;
}) {
  return presenting ? (
    <span dir="auto" id={id}>
      {title}
    </span>
  ) : (
    <Link dir="auto" href={href} id={id}>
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
  const toast = useToast();
  const query = useWeeklyReview({
    actorId,
    actorRole,
    presenting,
    initialData,
  });
  const data = query.data;
  const write = useWeeklyReviewWrite({ actorId, actorRole, presenting });
  const sending = useRef(false);
  const [editor, setEditor] = useState<ReviewEditor | null>(null);
  const openedBy = useRef<HTMLButtonElement>(null);
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const [checkingSession, refreshSession] = useTransition();
  const presentationLink = useRef<HTMLAnchorElement>(null);
  const refreshing = query.isFetching || checkingSession;
  const activeEditor =
    data &&
    editor &&
    editor.weekStart === data.period.weekStart &&
    (write.isPending ||
      (editor.kind === "decision"
        ? data.decisions.some(
            ({ id, actions }) => id === editor.task.id && actions.length,
          )
        : data.blocked.some(
            ({ id, canAddHelper }) => id === editor.task.id && canAddHelper,
          )))
      ? editor
      : null;

  function openEditor(next: ReviewEditor, trigger: HTMLButtonElement) {
    if (sending.current) return;
    openedBy.current = trigger;
    setEditor(next);
  }

  async function save(change: WeeklyReviewMutation) {
    if (!online || sending.current) return;
    sending.current = true;
    try {
      await write.mutateAsync(change);
      setEditor(null);
      const message =
        change.action === "FINISH"
          ? "weekReviewed"
          : change.action === "ADD_HELPER"
            ? "helperAdded"
            : "decisionSaved";
      toast({ message: t(message) });
    } catch (error) {
      const status = error instanceof MyDayApiError ? error.status : 0;
      if ([401, 403, 404, 409].includes(status)) setEditor(null);
      const message =
        status === 401
          ? errors("unauthenticated")
          : status === 403
            ? errors("forbidden")
            : status === 404 || status === 409
              ? t("reviewChanged")
              : status === 400
                ? errors("invalidInput")
                : t("couldNotSave");
      toast({ message, tone: "error" });
    } finally {
      sending.current = false;
    }
  }

  const preserveFinishFocus = useCallback(
    (button: HTMLButtonElement | null) => {
      if (!button) return;
      return () => {
        if (document.activeElement !== button) return;
        queueMicrotask(() => {
          if (!button.isConnected && document.activeElement === document.body)
            stageHeading.current?.focus();
        });
      };
    },
    [],
  );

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

    if (step === "decisions") {
      if (!data.decisions.length) return <p>{t("noDecisions")}</p>;
      return (
        <ul className={styles.list}>
          {data.decisions.map((task) => {
            const titleId = `review-decision-${task.id}`;
            return (
              <li className={styles.row} key={task.id}>
                <div className={styles.rowHeading}>
                  <ReviewTitle
                    id={titleId}
                    title={task.title}
                    href={`/tasks/${encodeURIComponent(task.id)}`}
                    presenting={presenting}
                  />
                  {decisionActions(task, data.people).length > 0 && (
                    <Button
                      aria-describedby={titleId}
                      aria-haspopup="dialog"
                      aria-disabled={write.isPending || undefined}
                      onClick={(event) =>
                        openEditor(
                          {
                            kind: "decision",
                            task,
                            weekStart: data.period.weekStart,
                          },
                          event.currentTarget,
                        )
                      }
                    >
                      {t("decide")}
                    </Button>
                  )}
                </div>
                <small className={styles.metadata}>
                  <bdi>{name(task.owner)}</bdi>
                  <time dateTime={task.dueDate}>{date(task.dueDate)}</time>
                  {task.rolloverCount > 0 && (
                    <span>
                      {t("carriedOver", {
                        count: task.rolloverCount,
                        number: String(task.rolloverCount),
                      })}
                    </span>
                  )}
                </small>
              </li>
            );
          })}
        </ul>
      );
    }

    if (step === "blocked") {
      if (!data.blocked.length) return <p>{t("noBlocked")}</p>;
      return (
        <ul className={styles.list}>
          {data.blocked.map((task) => {
            const titleId = `review-blocked-${task.id}`;
            const helping = data.people.filter(({ id }) =>
              task.helperIds.includes(id),
            );
            return (
              <li className={styles.row} key={task.id}>
                <div className={styles.rowHeading}>
                  <ReviewTitle
                    id={titleId}
                    title={task.title}
                    href={`/tasks/${encodeURIComponent(task.id)}`}
                    presenting={presenting}
                  />
                  {task.canAddHelper &&
                    availableHelpers(task, data.people).length > 0 && (
                      <Button
                        aria-describedby={titleId}
                        aria-haspopup="dialog"
                        aria-disabled={write.isPending || undefined}
                        onClick={(event) =>
                          openEditor(
                            {
                              kind: "helper",
                              task,
                              weekStart: data.period.weekStart,
                            },
                            event.currentTarget,
                          )
                        }
                      >
                        {t("actions.ADD_HELPER")}
                      </Button>
                    )}
                </div>
                <small>
                  <bdi>{name(task.owner)}</bdi>
                </small>
                {task.blockedReason && <p dir="auto">{task.blockedReason}</p>}
                {helping.length > 0 && (
                  <div className={styles.helpers}>
                    <span>{t("helping")}</span>
                    <ul aria-label={t("helping")}>
                      {helping.map((person) => (
                        <li key={person.id}>
                          <bdi>{name(person)}</bdi>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            );
          })}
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

    if (step === "loadCheck") {
      const completedDate = data.review?.completedAt
        ? todayInBusinessTz(new Date(data.review.completedAt))
        : undefined;
      const people = presenting
        ? []
        : [...data.load.people].sort((left, right) =>
            name(left.person).localeCompare(name(right.person), locale),
          );
      return (
        <div className={styles.sectionContent}>
          <p className={styles.summary}>
            {t("teamLoad", {
              count: data.load.total,
              number: String(data.load.total),
            })}
          </p>
          {people.length > 0 && (
            <ul aria-label={t("personalLoad")} className={styles.load}>
              {people.map(({ person, count }) => (
                <li key={person.id}>
                  <bdi>{name(person)}</bdi>
                  <span className={styles.loadTrack} aria-hidden="true">
                    <span
                      style={{
                        inlineSize: `${data.load.total ? (count / data.load.total) * 100 : 0}%`,
                      }}
                    />
                  </span>
                  <span>{count}</span>
                </li>
              ))}
            </ul>
          )}
          {completedDate && (
            <p className={styles.reviewed} role="status">
              <CircleCheck size={20} aria-hidden="true" />
              <time dateTime={completedDate}>
                {t("reviewCompleted", { date: date(completedDate) })}
              </time>
            </p>
          )}
        </div>
      );
    }

    return null;
  }

  return (
    <>
      <ReviewPresentation
        isLoading={online && query.isLoading && !query.errorUpdatedAt}
        stageHeadingRef={stageHeading}
        finalAction={
          data?.canFinish &&
          !data.review?.completedAt && (
            <Button
              ref={preserveFinishFocus}
              variant="primary"
              aria-disabled={!online || write.isPending || undefined}
              aria-busy={write.isPending || undefined}
              onClick={() =>
                void save({
                  action: "FINISH",
                  weekStart: data.period.weekStart,
                })
              }
            >
              {t("finish")}
            </Button>
          )
        }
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
            {data &&
              query.isRefetchError &&
              readNotice(t("refreshUnavailable"))}
            <Link
              ref={presentationLink}
              className={styles.presentationLink}
              href={presenting ? "/review" : "/review/present"}
              prefetch={presenting ? false : undefined}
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
      <ReviewDecisionSheet
        editor={activeEditor}
        data={data}
        busy={write.isPending}
        online={online}
        onChange={(open) => {
          if (!open && !sending.current) setEditor(null);
        }}
        onSave={save}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = openedBy.current?.isConnected
            ? openedBy.current
            : stageHeading.current;
          target?.focus();
        }}
      />
    </>
  );
}
