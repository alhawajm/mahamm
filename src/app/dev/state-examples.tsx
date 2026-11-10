"use client";

import { useTranslations } from "next-intl";
import {
  Field,
  Textarea,
  Select,
  Combobox,
  fieldDescriptionId,
} from "../../components/ui/controls";
import {
  SegmentedProgress,
  StatTile,
  TaskRow,
} from "../../components/ui/content";
import { DatePicker } from "../../components/ui/date-picker";
import styles from "./dev.module.css";

export function FieldStateExamples() {
  const t = useTranslations("Ui");
  const options = ["website", "launch", "operations"].map((value) => ({
    value,
    label: t(`projects.${value}`),
  }));
  return (
    <div className={styles.grid}>
      <Field
        id="invalid-notes"
        label={`${t("field.notes")} · ${t("states.error")}`}
        error={t("overlays.error")}
      >
        <Textarea
          id="invalid-notes"
          invalid
          aria-describedby={fieldDescriptionId("invalid-notes")}
        />
      </Field>
      <Field
        id="disabled-notes"
        label={`${t("field.notes")} · ${t("states.disabled")}`}
      >
        <Textarea id="disabled-notes" disabled />
      </Field>
      <Field
        id="invalid-select"
        label={`${t("field.project")} · ${t("states.error")}`}
        error={t("field.projectError")}
      >
        <Select
          id="invalid-select"
          options={options}
          value=""
          onValueChange={() => {}}
          placeholder={t("field.projectPlaceholder")}
          aria-invalid="true"
          aria-describedby={fieldDescriptionId("invalid-select")}
        />
      </Field>
      <Field
        id="invalid-combobox"
        label={`${t("field.search")} · ${t("states.error")}`}
        error={t("field.projectError")}
      >
        <Combobox
          id="invalid-combobox"
          options={options}
          value=""
          onValueChange={() => {}}
          placeholder={t("field.projectPlaceholder")}
          searchLabel={t("field.search")}
          emptyLabel={t("field.empty")}
          aria-invalid="true"
          aria-describedby={fieldDescriptionId("invalid-combobox")}
        />
      </Field>
    </div>
  );
}

export function ContentStateExamples() {
  const t = useTranslations("Ui");
  const labels = {
    TODO: t("status.TODO"),
    IN_PROGRESS: t("status.IN_PROGRESS"),
    IN_REVIEW: t("status.IN_REVIEW"),
    DONE: t("status.DONE"),
    DROPPED: t("status.DROPPED"),
  };
  const progressLabels = {
    done: labels.DONE,
    progress: labels.IN_PROGRESS,
    review: labels.IN_REVIEW,
    todo: labels.TODO,
  };
  return (
    <div className={styles.stack}>
      <TaskRow
        title={t("content.completedTitle")}
        status="DROPPED"
        labels={labels}
        menuLabel={t("status.menu")}
        meta={<span>{t("content.rollover")}</span>}
      />
      <div className={styles.grid}>
        <StatTile
          label={t("content.tile")}
          value="8"
          delta={t("content.downDelta")}
          trend="down"
        />
        <StatTile
          label={t("content.tile")}
          value="0"
          delta={t("content.neutralDelta")}
          trend="neutral"
        />
      </div>
      <SegmentedProgress
        total={0}
        done={0}
        progress={0}
        review={0}
        label={t("content.emptyProgress")}
        labels={progressLabels}
      />
      <SegmentedProgress
        total={20}
        done={20}
        progress={0}
        review={0}
        label={t("content.fullProgress")}
        labels={progressLabels}
      />
    </div>
  );
}

export function DisabledDateExample({ locale }: { locale: "en" | "ar" }) {
  const t = useTranslations("Ui");
  return (
    <DatePicker
      label={`${t("date.label")} · ${t("states.disabled")}`}
      value="2026-10-29"
      onValueChange={() => {}}
      today="2026-10-28"
      locale={locale}
      disabled
      labels={{
        today: t("date.today"),
        tomorrow: t("date.tomorrow"),
        thursday: t("date.thursday"),
        nextWeek: t("date.nextWeek"),
        pick: t("date.pick"),
        nonWorking: t("date.nonWorking"),
        holiday: t("date.holiday"),
        previousMonth: t("date.previousMonth"),
        nextMonth: t("date.nextMonth"),
      }}
    />
  );
}
