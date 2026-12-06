"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ListChecks } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Button } from "../../components/ui/basic-controls";
import { Skeleton } from "../../components/ui/content";
import {
  dailyDigestActorHeader,
  dailyDigestAnchorId,
  dailyDigestToggleId,
  digestContentSchema,
} from "../../lib/digest";
import { myDayKey } from "../../lib/my-day-key";
import { reminderDetailsHeader } from "../../lib/reminders";
import { taskApiError } from "./data";
import styles from "./daily-digest.module.css";

function toggleDigest(open: boolean) {
  const url = new URL(window.location.href);
  if (open) {
    url.searchParams.set("digest", "open");
  } else {
    url.searchParams.delete("digest");
    if (url.hash === `#${dailyDigestAnchorId}`) url.hash = "";
  }
  window.history.replaceState(null, "", url);
}

function DigestContent({ actorId }: { actorId: string }) {
  const t = useTranslations("DailyDigest");
  const query = useQuery({
    queryKey: [...myDayKey(actorId), "digest"],
    refetchOnMount: "always",
    refetchInterval: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/my-day/digest", {
        headers: {
          [dailyDigestActorHeader]: actorId,
          [reminderDetailsHeader]: "1",
        },
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw await taskApiError(response);
      return digestContentSchema.parse(await response.json());
    },
  });

  if (query.isError) {
    return (
      <div className={styles.problem}>
        <p role="alert">{t("unavailable")}</p>
        <Button onClick={() => void query.refetch()}>{t("retry")}</Button>
      </div>
    );
  }
  // Account-scoped cache entries can still contain tasks that changed visibility.
  if (!query.isFetchedAfterMount || !query.data)
    return <Skeleton kind="row" label={t("loading")} />;
  if (!query.data.sections.length) return <p role="status">{t("empty")}</p>;

  return (
    <>
      <div className={styles.groups}>
        {query.data.sections.map(({ kind, items, count }) => (
          <section key={kind} className={styles.group}>
            <h3>
              <span>{t(`sections.${kind}`)}</span>
              <span>{count}</span>
            </h3>
            {items.length > 0 && (
              <ul>
                {items.map(({ id, title, waitingWorkingDays }) => {
                  const encodedId = encodeURIComponent(id);
                  const waitId = `digest-wait-${encodedId}`;
                  return (
                    <li key={id} className={styles.row}>
                      <Link
                        prefetch={false}
                        aria-describedby={
                          waitingWorkingDays === undefined ? undefined : waitId
                        }
                        href={
                          kind === "requests"
                            ? `/inbox?tab=received&task=${encodedId}`
                            : `/tasks/${encodedId}`
                        }
                      >
                        <bdi dir="auto">{title}</bdi>
                      </Link>
                      {waitingWorkingDays !== undefined && (
                        <span id={waitId} className={styles.wait}>
                          {t("waiting", {
                            count: waitingWorkingDays,
                            number: String(waitingWorkingDays),
                          })}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ))}
      </div>
      {query.data.remainingCount > 0 && (
        <p className={styles.more}>
          {t("more", {
            count: query.data.remainingCount,
            number: String(query.data.remainingCount),
          })}
        </p>
      )}
    </>
  );
}

export function DailyDigest({
  actorId,
  online,
}: {
  actorId: string;
  online: boolean;
}) {
  const t = useTranslations("DailyDigest");
  const search = useSearchParams();
  const open = search.get("digest") === "open";
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open || window.location.hash !== `#${dailyDigestAnchorId}`) return;
    const frame = requestAnimationFrame(() => toggle.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, search]);

  return (
    <section
      id={dailyDigestAnchorId}
      className={styles.digest}
      aria-labelledby={dailyDigestToggleId}
    >
      <h2>
        <button
          type="button"
          id={dailyDigestToggleId}
          ref={toggle}
          className={styles.toggle}
          aria-expanded={open}
          aria-controls="daily-digest-content"
          onClick={() => toggleDigest(!open)}
        >
          <ListChecks size={18} aria-hidden="true" />
          <span>{t("title")}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </h2>
      <div id="daily-digest-content" hidden={!open} className={styles.content}>
        {open &&
          (online ? (
            <DigestContent actorId={actorId} />
          ) : (
            <p role="status">{t("offline")}</p>
          ))}
      </div>
    </section>
  );
}
