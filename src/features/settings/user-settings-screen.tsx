"use client";

import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { RouteFeedback } from "../../components/shell/route-placeholder";
import shell from "../../components/shell/route-placeholder.module.css";
import { Avatar, Card } from "../../components/ui/content";
import { Button, Field, Select, Switch } from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import {
  adminRoleSchema,
  adminSettingsActorHeader,
  adminSettingsSchema,
  type AdminSettings,
  type AdminUserUpdate,
} from "../../lib/admin-settings";
import { useCapture } from "../capture/provider";
import styles from "./settings.module.css";

type User = AdminSettings["users"][number];
const noDepartment = "no-department";

function personName(user: User, locale: string) {
  return locale === "ar" ? user.nameAr || user.nameEn : user.nameEn;
}

function UserEditor({
  actorId,
  user,
  departments,
  online,
  onSaving,
  onSaved,
}: {
  actorId: string;
  user: User;
  departments: AdminSettings["departments"];
  online: boolean;
  onSaving(saving: boolean): void;
  onSaved(settings: AdminSettings): void;
}) {
  const t = useTranslations("AdminSettings");
  const locale = useLocale();
  const [role, setRole] = useState(user.role);
  const [active, setActive] = useState(user.active);
  const [departmentId, setDepartmentId] = useState(user.departmentId);
  const patch: AdminUserUpdate = {
    ...(role !== user.role && { role }),
    ...(active !== user.active && { active }),
    ...(departmentId !== user.departmentId && { departmentId }),
  };
  const dirty = Object.keys(patch).length > 0;
  const save = useMutation({
    mutationFn: async () => {
      const response = await fetch(
        `/api/admin/settings/users/${encodeURIComponent(user.id)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            [adminSettingsActorHeader]: actorId,
          },
          body: JSON.stringify(patch),
        },
      );
      if (!response.ok)
        throw new Error(response.status === 409 ? "conflict" : "unavailable");
      return adminSettingsSchema.parse(await response.json());
    },
    onMutate: () => onSaving(true),
    onSuccess: onSaved,
    onSettled: () => onSaving(false),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dirty && online && !save.isPending) save.mutate();
  }

  return (
    <form
      className={styles.notifications}
      onSubmit={submit}
      aria-busy={save.isPending}
    >
      <Field id="settings-user-role" label={t("role")}>
        <Select
          id="settings-user-role"
          options={adminRoleSchema.options.map((value) => ({
            value,
            label: t(`roles.${value}`),
          }))}
          value={role}
          onValueChange={(value) => {
            const parsed = adminRoleSchema.safeParse(value);
            if (parsed.success) setRole(parsed.data);
          }}
          disabled={save.isPending}
        />
      </Field>
      <Field id="settings-user-department" label={t("department")}>
        <Select
          id="settings-user-department"
          value={departmentId ?? noDepartment}
          options={[
            { value: noDepartment, label: t("noDepartment") },
            ...departments.map((department) => ({
              value: department.id,
              label: locale === "ar" ? department.nameAr : department.nameEn,
            })),
          ]}
          onValueChange={(value) =>
            setDepartmentId(value === noDepartment ? null : value)
          }
          disabled={save.isPending}
        />
      </Field>
      <Switch
        label={t("active")}
        checked={active}
        onCheckedChange={setActive}
        disabled={save.isPending}
      />
      {!online && (
        <p className={styles.hint} role="status">
          {t("offline")}
        </p>
      )}
      {save.isError && (
        <p className={styles.error} role="alert">
          {t(save.error.message === "conflict" ? "keepAdmin" : "saveError")}
        </p>
      )}
      <div className={styles.actions}>
        <Button
          type="submit"
          variant="primary"
          disabled={!online || !dirty}
          loading={save.isPending}
        >
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

export function UserSettingsScreen({
  actorId,
  initial,
}: {
  actorId: string;
  initial: AdminSettings;
}) {
  const t = useTranslations("AdminSettings");
  const locale = useLocale();
  const { online } = useCapture();
  const router = useRouter();
  const [settings, setSettings] = useState(initial);
  const [selected, setSelected] = useState<User | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [accessChanged, setAccessChanged] = useState(false);

  if (accessChanged) return <RouteFeedback kind="forbidden" />;

  return (
    <div className={styles.screen}>
      <header className={styles.managementHeader}>
        <Link href="/settings/admin" className={shell.back}>
          <DirectionalIcon name="arrow-left" size={18} />
          {t("back")}
        </Link>
        <h1>{t("users")}</h1>
      </header>
      {!online && (
        <p className={styles.offline} role="status">
          {t("offline")}
        </p>
      )}
      <Card className={styles.memberCard}>
        <ul className={styles.members}>
          {settings.users.map((user) => {
            const name = personName(user, locale);
            return (
              <li key={user.id}>
                <button
                  type="button"
                  className={styles.member}
                  onClick={() => {
                    setSaved(false);
                    setSelected(user);
                  }}
                >
                  <span aria-hidden="true">
                    <Avatar
                      name={name}
                      userId={user.active ? user.id : undefined}
                    />
                  </span>
                  <span className={styles.identity}>
                    <bdi dir="auto">{name}</bdi>
                    <bdi className={styles.hint} dir="ltr">
                      {user.email}
                    </bdi>
                  </span>
                  <span className={styles.access}>
                    {t(`roles.${user.role}`)}
                    {!user.active && <small>{t("inactive")}</small>}
                  </span>
                  <DirectionalIcon name="chevron-right" size={18} />
                </button>
              </li>
            );
          })}
        </ul>
      </Card>
      {saved && (
        <p className={styles.hint} role="status">
          {t("saved")}
        </p>
      )}
      <Sheet
        trigger={null}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setSelected(null);
        }}
        title={t("editUser")}
        description={
          selected && <bdi dir="auto">{personName(selected, locale)}</bdi>
        }
        closeLabel={t("close")}
      >
        {selected && (
          <UserEditor
            key={selected.id}
            actorId={actorId}
            user={selected}
            departments={settings.departments}
            online={online}
            onSaving={setSaving}
            onSaved={(next) => {
              const current = next.users.find(({ id }) => id === actorId);
              if (current?.active !== true || current.role !== "ADMIN") {
                setAccessChanged(true);
                router.replace(current?.active ? "/settings" : "/sign-in");
                return;
              }
              setSettings(next);
              setSelected(null);
              setSaved(true);
            }}
          />
        )}
      </Sheet>
    </div>
  );
}
