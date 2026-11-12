"use client";

import { SlidersHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button, Checkbox, Field, Select } from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import type {
  ProjectDetailDto,
  ProjectListDto,
  ProjectListInput,
  ProjectTaskFilters,
} from "../../lib/projects";
import { usePersonName } from "./project-controls";
import styles from "./project-screens.module.css";

export function ProjectsFilters({
  filters,
  options,
  onApply,
}: {
  filters: ProjectListInput;
  options: ProjectListDto;
  onApply: (value: ProjectListInput) => void;
}) {
  const t = useTranslations("Projects");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  return (
    <Sheet
      open={open}
      onOpenChange={(value) => {
        if (value) setDraft(filters);
        setOpen(value);
      }}
      trigger={
        <Button id="project-filters" variant="ghost">
          <SlidersHorizontal aria-hidden="true" size={18} />
          {t("filters")}
        </Button>
      }
      title={t("filters")}
      description={t("projectFiltersDescription")}
      closeLabel={t("close")}
    >
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          onApply(draft);
          setOpen(false);
        }}
      >
        <Field id="project-department-filter" label={t("filter.department")}>
          <Select
            id="project-department-filter"
            value={draft.departmentId ?? "all"}
            onValueChange={(value) =>
              setDraft({
                ...draft,
                departmentId: value === "all" ? undefined : value,
              })
            }
            options={[
              { value: "all", label: t("filter.allDepartments") },
              ...options.departments.map((item) => ({
                value: item.id,
                label: locale === "ar" ? item.nameAr : item.nameEn,
              })),
            ]}
          />
        </Field>
        <Field id="project-type-filter" label={t("filter.type")}>
          <Select
            id="project-type-filter"
            value={draft.type ?? "all"}
            onValueChange={(value) =>
              setDraft({
                ...draft,
                type:
                  value === "all" ? undefined : (value as "STANDARD" | "EVENT"),
              })
            }
            options={[
              { value: "all", label: t("filter.allTypes") },
              { value: "STANDARD", label: t("types.STANDARD") },
              { value: "EVENT", label: t("types.EVENT") },
            ]}
          />
        </Field>
        <Checkbox
          id="project-mine-filter"
          label={t("filter.mine")}
          checked={draft.mine}
          onCheckedChange={(checked) =>
            setDraft({ ...draft, mine: checked === true })
          }
        />
        <div className={styles.formActions}>
          <Button
            variant="ghost"
            onClick={() => {
              onApply({ mine: false });
              setOpen(false);
            }}
          >
            {t("clearFilters")}
          </Button>
          <Button variant="primary" type="submit">
            {t("applyFilters")}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

export function ProjectWorkFilters({
  filters,
  project,
  onApply,
}: {
  filters: ProjectTaskFilters;
  project: ProjectDetailDto;
  onApply: (value: ProjectTaskFilters) => void;
}) {
  const t = useTranslations("Projects");
  const name = usePersonName();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const owners = new Set(project.tasks.map((task) => task.ownerId));
  return (
    <Sheet
      open={open}
      onOpenChange={(value) => {
        if (value) setDraft(filters);
        setOpen(value);
      }}
      trigger={
        <Button id="project-filters" variant="ghost">
          <SlidersHorizontal aria-hidden="true" size={18} />
          {t("filters")}
        </Button>
      }
      title={t("filters")}
      description={t("taskFiltersDescription")}
      closeLabel={t("close")}
    >
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          onApply(draft);
          setOpen(false);
        }}
      >
        <Field id="project-owner-filter" label={t("filter.owner")}>
          <Select
            id="project-owner-filter"
            value={draft.ownerId ?? "all"}
            onValueChange={(value) =>
              setDraft({
                ...draft,
                ownerId: value === "all" ? undefined : value,
              })
            }
            options={[
              { value: "all", label: t("filter.allOwners") },
              ...project.people
                .filter((person) => owners.has(person.id))
                .map((person) => ({ value: person.id, label: name(person) })),
            ]}
          />
        </Field>
        <Field id="project-due-filter" label={t("filter.due")}>
          <Select
            id="project-due-filter"
            value={draft.due ?? "all"}
            onValueChange={(value) =>
              setDraft({
                ...draft,
                due:
                  value === "all"
                    ? undefined
                    : (value as ProjectTaskFilters["due"]),
              })
            }
            options={[
              { value: "all", label: t("filter.allDates") },
              ...(["OVERDUE", "WEEK", "LATER"] as const).map((value) => ({
                value,
                label: t(`filter.${value}`),
              })),
            ]}
          />
        </Field>
        <Checkbox
          id="project-blocked-filter"
          label={t("filter.blocked")}
          checked={draft.blocked}
          onCheckedChange={(checked) =>
            setDraft({ ...draft, blocked: checked === true })
          }
        />
        <div className={styles.formActions}>
          <Button
            variant="ghost"
            onClick={() => {
              onApply({ blocked: false });
              setOpen(false);
            }}
          >
            {t("clearFilters")}
          </Button>
          <Button variant="primary" type="submit">
            {t("applyFilters")}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
