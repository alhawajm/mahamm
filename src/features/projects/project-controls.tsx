"use client";

import {
  AlertCircle,
  CheckCircle2,
  Ellipsis,
  Folder,
  Pin,
  PinOff,
} from "lucide-react";
import * as DropdownMenu from "radix-ui/dropdown-menu";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "../../components/ui/controls";
import type { ProjectDto, ProjectPerson } from "../../lib/projects";
export { projectErrorKey } from "./data";
import styles from "./project-screens.module.css";

export function usePersonName() {
  const locale = useLocale();
  const t = useTranslations("Projects");
  return (person: ProjectPerson) =>
    person.active
      ? locale === "ar"
        ? person.nameAr || person.nameEn
        : person.nameEn
      : t("formerMember");
}

export function ProjectProgress({
  project,
  detail = false,
}: {
  project: {
    metrics: Pick<
      ProjectDto["metrics"],
      "done" | "total" | "inProgress" | "inReview" | "progress"
    >;
  };
  detail?: boolean;
}) {
  const t = useTranslations("Projects");
  const { done, total, inProgress, inReview, progress } = project.metrics;
  const parts = [done, inProgress, inReview];
  return (
    <div
      className={styles.progress}
      id={detail ? "project-progress" : undefined}
    >
      <span>{t("progress", { done, total })}</span>
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-label={t("progressLabel")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        aria-valuetext={t("progress", { done, total })}
      >
        {parts.map((count, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={styles[`segment${index}`]}
            style={{ inlineSize: `${total ? (count / total) * 100 : 0}%` }}
          />
        ))}
      </div>
    </div>
  );
}

export function ProjectHealth({ project }: { project: ProjectDto }) {
  const t = useTranslations("Projects");
  const { status, reason, count } = project.metrics.health;
  const Icon = status === "ON_TRACK" ? CheckCircle2 : AlertCircle;
  return (
    <details className={styles.health} data-health={status}>
      <summary>
        <Icon size={16} aria-hidden="true" />
        <span>{t(`health.${status}`)}</span>
      </summary>
      <p>{t(`reason.${reason}`, { count })}</p>
    </details>
  );
}

export type ProjectCommand = "edit" | "archive" | "restore" | "delete";
export function ProjectMenu({
  project,
  onAction,
  disabled,
}: {
  project: ProjectDto;
  onAction: (command: ProjectCommand, project: ProjectDto) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("Projects");
  if (!Object.values(project.permissions).some(Boolean)) return null;
  const openDialog = (command: ProjectCommand) => {
    // Let the menu restore its trigger before the sheet takes focus.
    requestAnimationFrame(() => onAction(command, project));
  };
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          id={`project-more-${project.id}`}
          variant="ghost"
          disabled={disabled}
          aria-label={t("more", { name: project.name })}
          title={t("more", { name: project.name })}
        >
          <Ellipsis size={20} aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={styles.menu}
          align="end"
          sideOffset={4}
        >
          {project.permissions.edit && (
            <DropdownMenu.Item
              className={styles.menuItem}
              onSelect={() => openDialog("edit")}
            >
              {t("edit")}
            </DropdownMenu.Item>
          )}
          {project.permissions.archive && (
            <DropdownMenu.Item
              className={styles.menuItem}
              onSelect={() =>
                onAction(
                  project.status === "ACTIVE" ? "archive" : "restore",
                  project,
                )
              }
            >
              {t(project.status === "ACTIVE" ? "archive" : "restore")}
            </DropdownMenu.Item>
          )}
          {project.permissions.delete && (
            <>
              <DropdownMenu.Separator className={styles.separator} />
              <DropdownMenu.Item
                className={`${styles.menuItem} ${styles.danger}`}
                onSelect={() => openDialog("delete")}
              >
                {t("delete")}
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function ProjectPin({
  project,
  disabled,
  onPin,
}: {
  project: ProjectDto;
  disabled?: boolean;
  onPin: (project: ProjectDto) => void;
}) {
  const t = useTranslations("Projects");
  const Icon = project.pinned ? PinOff : Pin;
  return (
    <Button
      id={`project-pin-${project.id}`}
      variant="ghost"
      disabled={disabled}
      className={styles.pin}
      aria-pressed={project.pinned}
      aria-label={t(project.pinned ? "unpin" : "pin", { name: project.name })}
      title={t(project.pinned ? "unpin" : "pin", { name: project.name })}
      onClick={() => onPin(project)}
    >
      <Icon size={18} aria-hidden="true" />
    </Button>
  );
}

export function ProjectMark() {
  return <Folder size={20} aria-hidden="true" className={styles.projectMark} />;
}
