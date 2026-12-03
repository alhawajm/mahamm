"use client";

import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { Card, Skeleton } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { adminSettingsActorHeader } from "../../lib/admin-settings";
import { adminSystemSchema, type AdminSystem } from "../../lib/admin-system";
import { BUSINESS_TZ } from "../../lib/time";
import { weeklySummaryHeader } from "../../lib/weekly-summary";
import { TestEmail } from "../admin-mail/test-email";
import { useCaptureControls } from "../capture/provider";
import { DeviceNotifications } from "../push/device-notifications";
import styles from "./admin-system.module.css";
import shell from "./settings.module.css";

function SystemLoading() {
  const t = useTranslations("AdminSystem");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 150);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? <Skeleton kind="row" label={t("loading")} /> : null;
}

function SystemTime({ instant }: { instant: string }) {
  const format = useFormatter();
  return (
    <time dateTime={instant} dir="auto">
      {format.dateTime(new Date(instant), {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: BUSINESS_TZ,
        calendar: "gregory",
        numberingSystem: "latn",
      })}
    </time>
  );
}

export function AdminSystemScreen({
  actorId,
  initialData,
  emailAvailable,
}: {
  actorId: string;
  initialData?: AdminSystem;
  emailAvailable: boolean;
}) {
  const t = useTranslations("AdminSystem");
  const mail = useTranslations("AdminMail");
  const settings = useTranslations("AdminSettings");
  const { online } = useCaptureControls();
  const query = useQuery({
    queryKey: ["admin-system", actorId],
    initialData,
    enabled: online,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/settings/system", {
        signal,
        cache: "no-store",
        headers: {
          [adminSettingsActorHeader]: actorId,
          [weeklySummaryHeader]: "1",
        },
      });
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw new Error("System status unavailable.");
      return adminSystemSchema.parse(await response.json());
    },
  });
  const data = query.data;
  const mayRefresh = online && !query.isFetching && data !== null;

  return (
    <div className={shell.screen}>
      <Link href="/settings/admin" className={styles.back}>
        <DirectionalIcon name="arrow-left" size={18} />
        {settings("back")}
      </Link>
      <header className={styles.heading}>
        <h1>{t("title")}</h1>
        {data !== null && (
          <Button
            aria-disabled={!mayRefresh}
            aria-busy={query.isFetching || undefined}
            onClick={() => {
              if (mayRefresh) void query.refetch();
            }}
          >
            <RefreshCw size={18} aria-hidden="true" />
            {t("refresh")}
          </Button>
        )}
      </header>
      {!online && (
        <p className={shell.offline} role="status">
          {t("offline")}
        </p>
      )}
      {online && query.isError && (
        <p className={shell.error} role="alert">
          {t(data ? "refreshFailed" : "unavailable")}
        </p>
      )}
      {data === null && (
        <p className={shell.error} role="alert">
          {t("noAccess")}
        </p>
      )}
      {online && query.isLoading && <SystemLoading />}
      {data && (
        <section aria-labelledby="system-health">
          <Card className={shell.card}>
            <h2 id="system-health">{t("health")}</h2>
            <dl className={styles.facts}>
              <div>
                <dt>{t("database")}</dt>
                <dd
                  data-status={data.database === "ok" ? "succeeded" : "failed"}
                >
                  {t(`databaseStates.${data.database}`)}
                </dd>
              </div>
              <div>
                <dt>{t("version")}</dt>
                <dd>
                  <bdi dir="ltr">{data.version}</bdi>
                </dd>
              </div>
              {data.revision && (
                <div>
                  <dt>{t("revision")}</dt>
                  <dd>
                    <bdi dir="ltr">{data.revision}</bdi>
                  </dd>
                </div>
              )}
              <div>
                <dt>{t("started")}</dt>
                <dd>
                  <SystemTime instant={data.startedAt} />
                </dd>
              </div>
            </dl>
          </Card>
        </section>
      )}
      {data !== null && (
        <section aria-labelledby="system-notifications">
          <Card className={shell.card}>
            <h2 id="system-notifications">{t("notifications")}</h2>
            <DeviceNotifications
              actorId={actorId}
              placement="system"
              disabledCopy={t("pushDisabled")}
            />
            <section aria-labelledby="system-email" className={styles.email}>
              <h3 id="system-email">{t("email")}</h3>
              <p className={shell.hint}>{mail("description")}</p>
              <TestEmail actorId={actorId} available={emailAvailable} />
            </section>
          </Card>
        </section>
      )}
      {data && (
        <section aria-labelledby="system-runs">
          <Card className={shell.card}>
            <h2 id="system-runs">{t("runs")}</h2>
            {data.runs.length ? (
              <ul className={styles.runs} role="list">
                {data.runs.map((run) => (
                  <li key={run.id} className={styles.run}>
                    <div>
                      <span>{t(`jobs.${run.job}`)}</span>
                      <p className={styles.runTime}>
                        <span>
                          {t("startedRun")}{" "}
                          <SystemTime instant={run.startedAt} />
                        </span>
                        {run.finishedAt && (
                          <span>
                            {t("finishedRun")}{" "}
                            <SystemTime instant={run.finishedAt} />
                          </span>
                        )}
                      </p>
                    </div>
                    <span className={styles.runStatus} data-status={run.status}>
                      {t(`runStates.${run.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={shell.hint}>
                {t(data.database === "ok" ? "noRuns" : "runsUnavailable")}
              </p>
            )}
          </Card>
        </section>
      )}
    </div>
  );
}
