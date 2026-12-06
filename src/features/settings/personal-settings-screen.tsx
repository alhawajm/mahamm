"use client";

import { useMutation } from "@tanstack/react-query";
import { ListChecks, Mail, ShieldCheck, UserRoundPlus } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { PreferencesControls } from "../../components/preferences-controls";
import { Avatar, Card } from "../../components/ui/content";
import { Button, Field, Input, Switch } from "../../components/ui/controls";
import {
  personalSettingsActorHeader,
  personalSettingsSchema,
  type PersonalSettings,
  type PersonalSettingsPatch,
} from "../../lib/personal-settings";
import { useCapture } from "../capture/provider";
import { DeviceNotifications } from "../push/device-notifications";
import styles from "./settings.module.css";

function NotificationSettings({
  actorId,
  initial,
  online,
}: {
  actorId: string;
  initial: PersonalSettings;
  online: boolean;
}) {
  const t = useTranslations("Settings");
  const [settings, setSettings] = useState(initial);
  const [changes, setChanges] = useState<PersonalSettingsPatch>({});
  const draft = {
    digestEnabled: changes.digestEnabled ?? settings.digestEnabled,
    digestTime: changes.digestTime ?? settings.digestTime,
    quietStart: changes.quietStart ?? settings.quietStart,
    quietEnd: changes.quietEnd ?? settings.quietEnd,
  };
  const dirty = Object.values(changes).some((value) => value !== undefined);
  const save = useMutation({
    mutationFn: async (patch: PersonalSettingsPatch) => {
      const response = await fetch("/api/me/settings", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          [personalSettingsActorHeader]: actorId,
        },
        body: JSON.stringify(patch),
      });
      if (!response.ok) throw new Error("Settings request failed.");
      return personalSettingsSchema.parse(await response.json());
    },
    onSuccess: (saved) => {
      setSettings(saved);
      setChanges({});
    },
  });

  function change<K extends keyof PersonalSettingsPatch>(
    name: K,
    value: PersonalSettingsPatch[K],
  ) {
    if (save.status !== "idle") save.reset();
    setChanges((previous) => ({
      ...previous,
      [name]: value === settings[name] ? undefined : value,
    }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (online && dirty && !save.isPending) save.mutate(changes);
  }

  return (
    <section aria-labelledby="settings-notifications">
      <Card className={styles.card}>
        <h2 id="settings-notifications">{t("notifications")}</h2>
        <DeviceNotifications
          key={actorId}
          actorId={actorId}
          placement="settings"
        />
        <form
          aria-labelledby="settings-notifications"
          aria-busy={save.isPending}
          className={styles.notifications}
          onSubmit={submit}
        >
          <fieldset className={styles.fields} disabled={save.isPending}>
            <legend className="sr-only">{t("dailyDigest")}</legend>
            <Switch
              label={t("digestReminder")}
              checked={draft.digestEnabled}
              onCheckedChange={(checked) => {
                change("digestEnabled", checked);
                if (!checked) change("digestTime", settings.digestTime);
              }}
            />
            <p className={styles.hint}>{t("digestHint")}</p>
            {draft.digestEnabled && (
              <Field id="settings-digest-time" label={t("digestTime")}>
                <Input
                  id="settings-digest-time"
                  type="time"
                  dir="ltr"
                  required
                  value={draft.digestTime}
                  onChange={(event) => change("digestTime", event.target.value)}
                />
              </Field>
            )}
          </fieldset>

          <fieldset className={styles.quietHours} disabled={save.isPending}>
            <legend>{t("quietHours")}</legend>
            <p className={styles.hint}>{t("quietHint")}</p>
            <div className={styles.timeFields}>
              <Field id="settings-quiet-start" label={t("quietStart")}>
                <Input
                  id="settings-quiet-start"
                  type="time"
                  dir="ltr"
                  required
                  value={draft.quietStart}
                  onChange={(event) => change("quietStart", event.target.value)}
                />
              </Field>
              <Field id="settings-quiet-end" label={t("quietEnd")}>
                <Input
                  id="settings-quiet-end"
                  type="time"
                  dir="ltr"
                  required
                  value={draft.quietEnd}
                  onChange={(event) => change("quietEnd", event.target.value)}
                />
              </Field>
            </div>
          </fieldset>

          <div className={styles.actions}>
            <Button
              variant="primary"
              type="submit"
              loading={save.isPending}
              disabled={!online || !dirty}
            >
              {t("saveNotifications")}
            </Button>
            {save.isError ? (
              <p className={styles.error} role="alert">
                {t("saveError")}
              </p>
            ) : (
              <p className={styles.hint} role="status">
                {save.isSuccess ? t("saved") : ""}
              </p>
            )}
          </div>
        </form>
      </Card>
    </section>
  );
}

export function PersonalSettingsScreen({
  actorId,
  initial,
  canManage,
  canEditTemplates,
  canInvite,
  problemReportMailto,
}: {
  actorId: string;
  initial: PersonalSettings;
  canManage: boolean;
  canEditTemplates: boolean;
  canInvite: boolean;
  problemReportMailto: string | null;
}) {
  const t = useTranslations("Settings");
  const templates = useTranslations("EventTemplates");
  const pages = useTranslations("Pages");
  const locale = useLocale();
  const { online } = useCapture();
  const { profile } = initial;
  const name =
    locale === "ar" ? profile.nameAr || profile.nameEn : profile.nameEn;
  const department =
    profile.department &&
    (locale === "ar" ? profile.department.nameAr : profile.department.nameEn);

  return (
    <div className={styles.screen}>
      <h1>{pages("settings.title")}</h1>
      {!online && (
        <p className={styles.offline} role="status">
          {t("offline")}
        </p>
      )}
      <section aria-labelledby="settings-profile">
        <Card className={styles.card}>
          <h2 id="settings-profile">{t("profile")}</h2>
          <div className={styles.profile}>
            <span aria-hidden="true">
              <Avatar name={name} userId={actorId} />
            </span>
            <div>
              <p className={styles.profileName}>
                <bdi dir="auto">{name}</bdi>
              </p>
              <p className={styles.hint}>
                {department ? (
                  <bdi dir="auto">{department}</bdi>
                ) : (
                  t("noDepartment")
                )}
              </p>
            </div>
          </div>
        </Card>
      </section>
      <section aria-labelledby="settings-appearance">
        <Card className={styles.card}>
          <h2 id="settings-appearance">{t("appearance")}</h2>
          <PreferencesControls
            idPrefix="settings-preference"
            disabled={!online}
          />
          <p className={styles.hint}>{t("weekStart")}</p>
        </Card>
      </section>
      <NotificationSettings
        actorId={actorId}
        initial={initial}
        online={online}
      />
      {canInvite && (
        <Link href="/settings/invitations" className={styles.adminLink}>
          <UserRoundPlus size={20} aria-hidden="true" />
          <span>{t("invitations")}</span>
          <DirectionalIcon name="chevron-right" size={18} />
        </Link>
      )}
      {canEditTemplates && (
        <Link href="/settings/templates" className={styles.adminLink}>
          <ListChecks size={20} aria-hidden="true" />
          <span>{templates("title")}</span>
          <DirectionalIcon name="chevron-right" size={18} />
        </Link>
      )}
      {canManage && (
        <Link href="/settings/admin" className={styles.adminLink}>
          <ShieldCheck size={20} aria-hidden="true" />
          <span>{pages("admin.title")}</span>
          <DirectionalIcon name="chevron-right" size={18} />
        </Link>
      )}
      {problemReportMailto && (
        <a
          href={`${problemReportMailto}?subject=${encodeURIComponent(t("problemSubject"))}`}
          className={styles.reportLink}
        >
          <Mail size={18} aria-hidden="true" />
          {t("reportProblem")}
        </a>
      )}
    </div>
  );
}
