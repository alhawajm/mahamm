"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import {
  Button,
  Field,
  Input,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { adminSettingsActorHeader } from "../../lib/admin-settings";
import {
  adminThresholdsSchema,
  adminThresholdValuesSchema,
  undoFitsDeletionWindow,
  type AdminThresholdField,
  type AdminThresholds,
  type AdminThresholdsUpdate,
} from "../../lib/admin-thresholds";
import { captureContextKey } from "../../lib/capture-context-key";
import { dayPlanKey } from "../../lib/day-plan-key";
import { myDayKey } from "../../lib/my-day-key";
import { overviewAttentionKey } from "../../lib/overview-attention-key";
import { useCaptureControls } from "../capture/provider";
import styles from "./admin-thresholds-screen.module.css";
import shell from "./settings.module.css";

const groups: readonly {
  heading: "requests" | "lateWork" | "workday" | "quietHours";
  fields: readonly AdminThresholdField[];
  hint?: "quietHint";
}[] = [
  {
    heading: "requests",
    fields: ["inboxReceiver", "inboxRequester", "review"],
  },
  {
    heading: "lateWork",
    fields: [
      "overdueRequester",
      "overdueEscalation",
      "staleOwner",
      "staleRequester",
    ],
  },
  {
    heading: "workday",
    fields: [
      "wipLimit",
      "rollover",
      "planHideAt",
      "undoSeconds",
      "deleteMinutes",
    ],
  },
  {
    heading: "quietHours",
    fields: ["quietStart", "quietEnd"],
    hint: "quietHint",
  },
];
const fields = groups.flatMap(({ fields }) => fields);
const times = new Set<AdminThresholdField>([
  "planHideAt",
  "quietStart",
  "quietEnd",
]);

class ThresholdSaveError extends Error {
  constructor(readonly status: number) {
    super(`Rule save failed (${status})`);
  }
}

function makeDraft(values: AdminThresholds["values"]) {
  return Object.fromEntries(
    fields.map((field) => [field, String(values[field])]),
  ) as Record<AdminThresholdField, string>;
}

export function AdminThresholdsScreen({
  actorId,
  initial,
}: {
  actorId: string;
  initial: AdminThresholds;
}) {
  const t = useTranslations("AdminThresholds");
  const router = useRouter();
  const client = useQueryClient();
  const { online } = useCaptureControls();
  const [snapshot, setSnapshot] = useState(initial);
  const [draft, setDraft] = useState(() => makeDraft(initial.values));
  const [invalid, setInvalid] = useState<AdminThresholdField[]>([]);
  const [windowInvalid, setWindowInvalid] = useState(false);
  const dirty =
    snapshot.needsRepair ||
    fields.some((field) => draft[field] !== String(snapshot.values[field]));

  const save = useMutation({
    networkMode: "always",
    mutationFn: async (input: AdminThresholdsUpdate) => {
      const response = await fetch("/api/admin/settings/thresholds", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          [adminSettingsActorHeader]: actorId,
        },
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new ThresholdSaveError(response.status);
      return adminThresholdsSchema.parse(await response.json());
    },
    onSuccess: (settings) => {
      setSnapshot(settings);
      setDraft(makeDraft(settings.values));
      for (const queryKey of [
        captureContextKey(actorId),
        myDayKey(actorId),
        dayPlanKey(actorId),
        overviewAttentionKey(actorId),
      ]) {
        void client.invalidateQueries({ queryKey });
      }
    },
    onError: (error) => {
      if (
        error instanceof ThresholdSaveError &&
        [401, 403].includes(error.status)
      )
        router.refresh();
    },
  });
  const status =
    save.error instanceof ThresholdSaveError ? save.error.status : undefined;
  const issue =
    status === 409
      ? "conflict"
      : status === 401 || status === 403
        ? "access"
        : "saveError";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || !dirty || save.isPending || status === 409) return;
    const input = Object.fromEntries(
      fields.map((field) => [
        field,
        times.has(field)
          ? draft[field]
          : draft[field].trim() === ""
            ? undefined
            : Number(draft[field]),
      ]),
    );
    const parsed = adminThresholdValuesSchema.safeParse(input);
    if (!parsed.success) {
      const bad = fields.filter((field) =>
        parsed.error.issues.some(({ path }) => path[0] === field),
      );
      setInvalid(bad);
      document.getElementById(`rule-${bad[0]}`)?.focus();
      return;
    }
    const changedWindow =
      snapshot.needsRepair ||
      parsed.data.undoSeconds !== snapshot.values.undoSeconds ||
      parsed.data.deleteMinutes !== snapshot.values.deleteMinutes;
    if (changedWindow && !undoFitsDeletionWindow(parsed.data)) {
      setWindowInvalid(true);
      document.getElementById("rule-undoSeconds")?.focus();
      return;
    }
    setInvalid([]);
    setWindowInvalid(false);
    save.mutate({ revision: snapshot.revision, values: parsed.data });
  }

  return (
    <div className={shell.screen}>
      <Link href="/settings/admin" className={styles.back}>
        <DirectionalIcon name="arrow-left" size={18} />
        {t("back")}
      </Link>
      <header>
        <h1>{t("title")}</h1>
        <p className={shell.hint}>{t("description")}</p>
      </header>
      <form
        className={styles.form}
        noValidate
        onSubmit={submit}
        aria-busy={save.isPending}
      >
        {groups.map(({ heading, fields, hint }) => (
          <fieldset
            key={heading}
            className={styles.group}
            disabled={save.isPending}
          >
            <legend>{t(`groups.${heading}`)}</legend>
            {hint && <p className={shell.hint}>{t(hint)}</p>}
            <div className={styles.fields}>
              {fields.map((field) => {
                const id = `rule-${field}`;
                const time = times.has(field);
                const problem =
                  field === "undoSeconds" && windowInvalid
                    ? "invalidWindow"
                    : invalid.includes(field)
                      ? time
                        ? "invalidTime"
                        : "invalidNumber"
                      : null;
                return (
                  <Field
                    key={field}
                    id={id}
                    label={t(`fields.${field}`)}
                    error={problem ? t(problem) : undefined}
                  >
                    <Input
                      id={id}
                      type={time ? "time" : "number"}
                      dir="ltr"
                      required
                      min={time ? undefined : 0}
                      step={
                        time ? undefined : field === "deleteMinutes" ? "any" : 1
                      }
                      value={draft[field]}
                      invalid={!!problem}
                      aria-describedby={
                        problem ? fieldDescriptionId(id) : undefined
                      }
                      onChange={({ currentTarget: { value } }) => {
                        setDraft((previous) => ({
                          ...previous,
                          [field]: value,
                        }));
                        setInvalid((previous) =>
                          previous.filter((item) => item !== field),
                        );
                        if (
                          field === "undoSeconds" ||
                          field === "deleteMinutes"
                        )
                          setWindowInvalid(false);
                        if (status !== 409 && (save.isError || save.isSuccess))
                          save.reset();
                      }}
                    />
                  </Field>
                );
              })}
            </div>
          </fieldset>
        ))}
        {snapshot.needsRepair && (
          <p className={shell.hint} role="status">
            {t("repair")}
          </p>
        )}
        {!online && (
          <p className={shell.offline} role="status">
            {t("offline")}
          </p>
        )}
        {save.isError && (
          <p className={shell.error} role="alert">
            {t(issue)}
          </p>
        )}
        <div className={shell.actions}>
          <Button
            variant="primary"
            type="submit"
            loading={save.isPending}
            disabled={!online || !dirty || status === 409}
          >
            {t("save")}
          </Button>
          {status === 409 && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => window.location.reload()}
            >
              {t("reload")}
            </Button>
          )}
          {save.isSuccess && (
            <p className={shell.hint} role="status">
              {t("saved")}
            </p>
          )}
        </div>
      </form>
    </div>
  );
}
