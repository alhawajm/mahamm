"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "../../components/ui/content";
import { Button, Field, Select } from "../../components/ui/controls";
import type { ProjectPerson } from "../../lib/projects";
import { formatDate } from "../my-day/task-row";
import type { useEventTemplatePreview, useEventTemplates } from "./data";
import { usePersonName } from "./project-controls";
import styles from "./project-event.module.css";

export function EventTemplateFields({
  catalog,
  preview,
  templateId,
  hasDate,
  owners,
  selectedOwners,
  pending,
  onTemplate,
  onOwner,
}: {
  catalog: ReturnType<typeof useEventTemplates>;
  preview: ReturnType<typeof useEventTemplatePreview>;
  templateId: string;
  hasDate: boolean;
  owners: readonly ProjectPerson[];
  selectedOwners: ReadonlyMap<string, string>;
  pending: boolean;
  onTemplate: (templateId: string) => void;
  onOwner: (itemId: string, ownerId: string) => void;
}) {
  const t = useTranslations("EventPlan");
  const locale = useLocale();
  const name = usePersonName();
  const [chooseOwners, setChooseOwners] = useState(false);
  const items = preview.isError ? undefined : preview.data?.items;

  function chooseTemplate(id: string) {
    setChooseOwners(false);
    onTemplate(id);
  }

  function offsetLabel(days: number) {
    if (days === 0) return t("eventDay");
    if (days % 7 === 0) {
      const count = Math.abs(days / 7);
      return t(days < 0 ? "weeksBefore" : "weeksAfter", {
        count,
        number: String(count),
      });
    }
    const count = Math.abs(days);
    return t(days < 0 ? "daysBefore" : "daysAfter", {
      count,
      number: String(count),
    });
  }

  if (catalog.isError)
    return (
      <div className={styles.problem} role="alert">
        <p>{t("catalogFailed")}</p>
        <Button
          variant="ghost"
          onClick={() => void catalog.refetch()}
          disabled={pending}
        >
          {t("retry")}
        </Button>
        {templateId && (
          <Button
            variant="ghost"
            onClick={() => chooseTemplate("")}
            disabled={pending}
          >
            {t("clearTemplate")}
          </Button>
        )}
      </div>
    );
  if (!catalog.data)
    return <Skeleton kind="row" label={t("loadingTemplates")} />;
  if (!catalog.data.templates.length) return null;

  return (
    <div className={styles.fields}>
      <Field id="project-event-template" label={t("template")}>
        <Select
          id="project-event-template"
          value={templateId ? `template:${templateId}` : "none"}
          disabled={pending}
          options={[
            { value: "none", label: t("noTemplate") },
            ...catalog.data.templates.map((template) => ({
              value: `template:${template.id}`,
              label:
                locale === "ar"
                  ? template.nameAr || template.nameEn
                  : template.nameEn,
            })),
          ]}
          onValueChange={(value) =>
            chooseTemplate(
              value === "none" ? "" : value.slice("template:".length),
            )
          }
        />
      </Field>
      {templateId && !hasDate && (
        <p className={styles.muted} role="status">
          {t("previewNeedsDate")}
        </p>
      )}
      {templateId && hasDate && preview.isError && (
        <div className={styles.problem} role="alert">
          <p>{t("previewFailed")}</p>
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => void preview.refetch()}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {templateId && hasDate && !preview.isError && !items && (
        <Skeleton kind="row" label={t("loadingPreview")} />
      )}
      {templateId && hasDate && items && (
        <section
          className={styles.preview}
          aria-labelledby="event-template-preview-title"
          data-event-template-preview
        >
          <div className={styles.heading}>
            <h2 id="event-template-preview-title">{t("preview")}</h2>
            {items.length > 0 && (
              <Button
                variant="ghost"
                disabled={pending}
                aria-expanded={chooseOwners}
                aria-controls="event-template-steps"
                onClick={() => setChooseOwners(!chooseOwners)}
              >
                {t(chooseOwners ? "hideOwners" : "chooseOwners")}
              </Button>
            )}
          </div>
          {items.length > 0 ? (
            <ol id="event-template-steps" className={styles.rows}>
              {items.map((item) => (
                <li
                  key={item.id}
                  data-event-template-row={item.id}
                  className={styles.previewRow}
                >
                  <div>
                    <bdi dir="auto">{item.title}</bdi>
                    <p className={styles.meta}>
                      <span>{offsetLabel(item.offsetDays)}</span>
                      <time dateTime={item.dueDate}>
                        {formatDate(item.dueDate, locale, {
                          dateStyle: "medium",
                        })}
                      </time>
                    </p>
                  </div>
                  {chooseOwners && (
                    <Select
                      id={`event-template-owner-${item.id}`}
                      value={
                        selectedOwners.get(item.id)
                          ? `owner:${selectedOwners.get(item.id)}`
                          : "later"
                      }
                      aria-label={t("ownerFor", { title: item.title })}
                      disabled={pending}
                      options={[
                        { value: "later", label: t("assignLater") },
                        ...owners.map((person) => ({
                          value: `owner:${person.id}`,
                          label: name(person),
                        })),
                      ]}
                      onValueChange={(value) =>
                        onOwner(
                          item.id,
                          value === "later" ? "" : value.slice("owner:".length),
                        )
                      }
                    />
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className={styles.muted}>{t("emptyTemplate")}</p>
          )}
        </section>
      )}
    </div>
  );
}
