"use client";

import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Textarea,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import {
  projectCreateInputSchema,
  type ProjectCreateInput,
  type ProjectDto,
  type ProjectListDto,
} from "../../lib/projects";
import { projectErrorKey, usePersonName } from "./project-controls";
import styles from "./project-screens.module.css";

export function ProjectForm({
  project,
  actorId,
  options,
  onClose,
  onCloseAutoFocus,
  onSave,
  pending,
  offline,
}: {
  project?: ProjectDto;
  actorId: string;
  options: ProjectListDto;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  onSave: (input: ProjectCreateInput) => Promise<void>;
  pending: boolean;
  offline: boolean;
}) {
  const t = useTranslations("Projects");
  const errors = useTranslations("ProjectErrors");
  const locale = useLocale();
  const personName = usePersonName();
  const nameField = useRef<HTMLInputElement>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [ownerId, setOwnerId] = useState(project?.owner.id ?? actorId);
  const [departmentIds, setDepartments] = useState(
    project?.departments.map((item) => item.id) ?? [],
  );
  const [type, setType] = useState<"STANDARD" | "EVENT">(
    project?.type ?? "STANDARD",
  );
  const isEvent = type === "EVENT";
  const [eventDate, setEventDate] = useState(project?.eventDate ?? "");
  const [nameInvalid, setNameInvalid] = useState(false);
  const [dateInvalid, setDateInvalid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const owners = [...options.owners];
  if (project && !owners.some((person) => person.id === project.owner.id))
    owners.unshift(project.owner);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || offline) return;
    setError(null);
    setNameInvalid(!name.trim());
    setDateInvalid(false);
    if (!name.trim()) {
      nameField.current?.focus();
      return;
    }
    const parsed = projectCreateInputSchema.safeParse({
      name,
      description: description || null,
      ownerId,
      departmentIds,
      type,
      eventDate: eventDate || null,
    });
    if (!parsed.success) {
      setError(errors("invalidInput"));
      if (parsed.error.issues.some((issue) => issue.path[0] === "eventDate")) {
        setDateInvalid(true);
        const disclosure = document.getElementById("project-details-toggle");
        if (disclosure instanceof HTMLDetailsElement) disclosure.open = true;
        requestAnimationFrame(() => dateField.current?.focus());
      }
      return;
    }
    try {
      await onSave(parsed.data);
    } catch (failure) {
      setError(errors(projectErrorKey(failure)));
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      trigger={<span hidden />}
      title={t(project ? "editTitle" : "createTitle")}
      description={t(project ? "editDescription" : "createDescription")}
      closeLabel={t("close")}
      initialFocusRef={nameField}
    >
      <form
        onSubmit={(event) => void submit(event)}
        noValidate
        className={styles.form}
        aria-busy={pending}
      >
        <Field
          id="project-name"
          label={t("fields.name")}
          error={nameInvalid ? t("nameRequired") : undefined}
        >
          <Input
            id="project-name"
            ref={nameField}
            value={name}
            required
            invalid={nameInvalid}
            aria-describedby={
              nameInvalid ? fieldDescriptionId("project-name") : undefined
            }
            disabled={pending}
            onChange={(event) => {
              setName(event.target.value);
              if (nameInvalid) setNameInvalid(false);
            }}
          />
        </Field>
        <details id="project-details-toggle" className={styles.disclosure}>
          <summary>{t("details")}</summary>
          <div className={styles.form}>
            <Field id="project-description" label={t("fields.description")}>
              <Textarea
                id="project-description"
                value={description}
                disabled={pending}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>
            <Field id="project-owner" label={t("fields.owner")}>
              <Select
                id="project-owner"
                value={ownerId}
                disabled={pending}
                onValueChange={setOwnerId}
                options={owners.map((person) => ({
                  value: person.id,
                  label: personName(person),
                  disabled: !person.active,
                }))}
              />
            </Field>
            <fieldset
              id="project-departments"
              className={styles.fieldset}
              disabled={pending}
            >
              <legend>{t("fields.departments")}</legend>
              {options.departments.map((department) => (
                <Checkbox
                  key={department.id}
                  id={`project-department-${department.id}`}
                  label={
                    <bdi>
                      {locale === "ar" ? department.nameAr : department.nameEn}
                    </bdi>
                  }
                  checked={departmentIds.includes(department.id)}
                  disabled={pending}
                  onCheckedChange={(checked) =>
                    setDepartments((current) =>
                      checked === true
                        ? [...current, department.id]
                        : current.filter((id) => id !== department.id),
                    )
                  }
                />
              ))}
            </fieldset>
            <Field id="project-type" label={t("fields.type")}>
              <Select
                id="project-type"
                value={type}
                disabled={pending}
                onValueChange={(value) =>
                  setType(value as "STANDARD" | "EVENT")
                }
                options={[
                  { value: "STANDARD", label: t("types.STANDARD") },
                  { value: "EVENT", label: t("types.EVENT") },
                ]}
              />
            </Field>
            {isEvent && (
              <Field
                id="project-event-date"
                label={t("fields.eventDate")}
                error={dateInvalid ? errors("invalidInput") : undefined}
              >
                <Input
                  id="project-event-date"
                  type="date"
                  ref={dateField}
                  value={eventDate}
                  disabled={pending}
                  invalid={dateInvalid}
                  aria-describedby={
                    dateInvalid
                      ? fieldDescriptionId("project-event-date")
                      : undefined
                  }
                  onChange={(event) => {
                    setEventDate(event.target.value);
                    setDateInvalid(false);
                  }}
                />
              </Field>
            )}
          </div>
        </details>
        {error && (
          <p className={styles.errorText} role="alert">
            {error}
          </p>
        )}
        {offline && (
          <p className={styles.notice} role="status">
            {t("offline")}
          </p>
        )}
        <div className={styles.formActions}>
          <Button variant="ghost" disabled={pending} onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            type="submit"
            id="project-form-save"
            loading={pending}
            disabled={offline}
          >
            {t(project ? "save" : "create")}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
