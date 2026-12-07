"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { dailyDigestActorHeader, digestContentSchema } from "../../lib/digest";
import { myDayKey } from "../../lib/my-day-key";
import { reminderDetailsHeader } from "../../lib/reminders";
import { DigestLoading, DigestProblem } from "./daily-digest-feedback";
import styles from "./daily-digest.module.css";
import { taskApiError } from "./data";

export function DigestContent({ actorId }: { actorId: string }) {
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

  if (query.isError)
    return <DigestProblem retry={() => void query.refetch()} />;
  // Account-scoped cache entries can still contain tasks that changed visibility.
  if (!query.isFetchedAfterMount || !query.data) return <DigestLoading />;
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
