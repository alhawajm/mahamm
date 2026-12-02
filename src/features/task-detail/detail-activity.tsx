"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button, Field } from "../../components/ui/controls";
import type {
  TaskCommentInput,
  TaskDetailPerson,
  TaskDetailTimelineEntry,
} from "../../lib/task-detail";
import { BUSINESS_TZ, calendarDateToStorage } from "../../lib/time";
import type { ActionProblem } from "../my-day/task-dialogs";
import styles from "./detail-content.module.css";
import { DetailMarkdown } from "./detail-markdown";
import {
  emptyMentionDraft,
  MentionTextarea,
  mentionIds,
} from "./detail-mentions";

export function DetailActivity({
  entries,
  people,
  canComment,
  online,
  busy,
  onComment,
}: {
  entries: readonly TaskDetailTimelineEntry[];
  people: readonly TaskDetailPerson[];
  canComment: boolean;
  online: boolean;
  busy: boolean;
  onComment(input: TaskCommentInput): Promise<ActionProblem | undefined>;
}) {
  const t = useTranslations("TaskDetail.activity");
  const statuses = useTranslations("Ui.status");
  const errorText = useTranslations("MyDay");
  const format = useFormatter();
  const locale = useLocale();
  const headingId = useId();
  const inputId = useId();
  const pending = useRef(false);
  const [draft, setDraft] = useState(emptyMentionDraft);
  const [problem, setProblem] = useState<ActionProblem>();
  const name = (person: TaskDetailPerson) =>
    locale === "ar" ? person.nameAr || person.nameEn : person.nameEn;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canComment || !online || busy || pending.current || !draft.text.trim())
      return;
    pending.current = true;
    setProblem(undefined);
    const submitted = draft;
    const ids = mentionIds(submitted);
    try {
      const failure = await onComment({
        body: submitted.text,
        ...(ids.length ? { mentionIds: ids } : {}),
      });
      setProblem(failure);
      if (!failure)
        setDraft((current) =>
          current === submitted ? emptyMentionDraft : current,
        );
    } catch {
      setProblem("couldNotSave");
    } finally {
      pending.current = false;
    }
  }

  function eventText(
    entry: Extract<TaskDetailTimelineEntry, { kind: "event" }>,
  ) {
    if (entry.status && entry.type === "STATUS_CHANGED")
      return t("statusTo", { status: statuses(entry.status) });
    if (entry.dueDate && entry.type === "DUE_CHANGED")
      return t("dueTo", {
        date: format.dateTime(calendarDateToStorage(entry.dueDate), {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
          numberingSystem: "latn",
        }),
      });
    return t(`events.${entry.type}`);
  }

  function timestamp(instant: string) {
    return (
      <time dateTime={instant} dir="auto">
        {format.dateTime(new Date(instant), {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
          timeZone: BUSINESS_TZ,
          numberingSystem: "latn",
        })}
      </time>
    );
  }

  return (
    <section className={styles.detailSection} aria-labelledby={headingId}>
      <header className={styles.sectionHeading}>
        <h2 id={headingId}>{t("title")}</h2>
      </header>
      {entries.length ? (
        <ol className={styles.timeline}>
          {entries.map((entry) =>
            entry.kind === "comment" ? (
              <li className={styles.comment} key={`comment:${entry.id}`}>
                <article>
                  <header className={styles.commentHeading}>
                    <bdi dir="auto">{name(entry.author)}</bdi>
                    {timestamp(entry.createdAt)}
                  </header>
                  <DetailMarkdown text={entry.body} />
                </article>
              </li>
            ) : (
              <li className={styles.activityEvent} key={`event:${entry.id}`}>
                <span>
                  {entry.actor && (
                    <>
                      <bdi dir="auto">{name(entry.actor)}</bdi>{" "}
                    </>
                  )}
                  {eventText(entry)}
                </span>
                {timestamp(entry.createdAt)}
                {entry.followUpTaskId && (
                  <a
                    className={styles.activityLink}
                    href={`/tasks/${encodeURIComponent(entry.followUpTaskId)}`}
                  >
                    {t("openFollowUp")}
                  </a>
                )}
              </li>
            ),
          )}
        </ol>
      ) : (
        <p className={styles.empty}>{t("empty")}</p>
      )}
      {canComment && (
        <form className={styles.commentForm} onSubmit={submit}>
          <Field id={inputId} label={t("comment")}>
            <MentionTextarea
              id={inputId}
              draft={draft}
              people={people}
              onChange={setDraft}
              required
            />
          </Field>
          {problem && (
            <p className={styles.problem} role="alert">
              {errorText(problem)}
            </p>
          )}
          <Button
            type="submit"
            disabled={!online || busy || !draft.text.trim()}
          >
            {t("post")}
          </Button>
        </form>
      )}
    </section>
  );
}
