"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Archive, CalendarDays, OctagonPause, WifiOff } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import {
  AvatarGroup,
  EmptyState,
  SectionHeader,
  Skeleton,
  StatusPill,
} from "../../components/ui/content";
import { Button, Chip } from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import type { ProjectView } from "../../lib/project-view";
import type {
  ProjectCreateInput,
  ProjectDetailDto,
  ProjectDto,
  ProjectListDto,
  ProjectListInput,
  ProjectTaskFilters,
} from "../../lib/projects";
import { calendarDateToStorage } from "../../lib/time";
import { useCapture } from "../capture/provider";
import { useProjectBoard, useProjectView } from "../project-board/data";
import { ProjectBoard } from "../project-board/project-board";
import {
  ProjectApiError,
  useProject,
  useProjectActions,
  useProjects,
} from "./data";
import {
  ProjectHealth,
  ProjectMark,
  ProjectMenu,
  ProjectPin,
  ProjectProgress,
  projectErrorKey,
  usePersonName,
  type ProjectCommand,
} from "./project-controls";
import { ProjectForm } from "./project-form";
import { ProjectsFilters, ProjectWorkFilters } from "./project-filters";
import styles from "./project-screens.module.css";

const statuses = [
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "DONE",
  "DROPPED",
] as const;
function subscribeOnline(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}
const onlineSnapshot = () => navigator.onLine;
const serverOnline = () => true;
function useOnline() {
  return useSyncExternalStore(subscribeOnline, onlineSnapshot, serverOnline);
}
function hidesCachedContent(error: unknown) {
  return (
    error instanceof ProjectApiError &&
    ["UNAUTHENTICATED", "FORBIDDEN", "NOT_FOUND"].includes(error.code)
  );
}
function useDelayedLoading(pending: boolean) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timeout = window.setTimeout(() => setVisible(true), 150);
    return () => window.clearTimeout(timeout);
  }, [pending]);
  if (!pending && visible) setVisible(false);
  return pending && visible;
}
function useFilterUrl() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  return {
    search,
    setFilters: (values: Record<string, string | boolean | undefined>) => {
      const parameters = new URLSearchParams();
      for (const [key, value] of Object.entries(values))
        if (value !== undefined && value !== false)
          parameters.set(key, String(value));
      router.push(`${pathname}${parameters.size ? `?${parameters}` : ""}`, {
        scroll: false,
      });
    },
  };
}
function Offline({ offline }: { offline: boolean }) {
  const t = useTranslations("Projects");
  return offline ? (
    <p className={styles.notice} role="status">
      <WifiOff aria-hidden="true" size={18} />
      {t("offline")}
    </p>
  ) : null;
}
function ReadProblem({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("Projects");
  const errors = useTranslations("ProjectErrors");
  return (
    <div className={styles.errorBox} role="alert">
      <div>
        <p>{t("readError")}</p>
        <p>{errors(projectErrorKey(error))}</p>
      </div>
      <Button onClick={retry}>{t("retry")}</Button>
    </div>
  );
}
export function ProjectFailure() {
  const router = useRouter();
  const t = useTranslations("Projects");
  return (
    <section className={styles.screen} aria-labelledby="projects-heading">
      <h1 id="projects-heading" tabIndex={-1}>
        {t("title")}
      </h1>
      <ReadProblem error={null} retry={() => router.refresh()} />
      <Link className={styles.backLink} href="/projects">
        {t("backToProjects")}
      </Link>
    </section>
  );
}

function useProjectInteraction(actorId: string, options: ProjectListDto) {
  const router = useRouter();
  const actions = useProjectActions(actorId, options);
  const online = useOnline();
  const [editor, setEditor] = useState<{ project?: ProjectDto } | null>(null);
  const [deleting, setDeleting] = useState<ProjectDto | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [deleteFailure, setDeleteFailure] = useState<unknown>(null);
  function command(op: ProjectCommand, project: ProjectDto) {
    setFailure(null);
    if (op === "edit") setEditor({ project });
    else if (op === "delete") {
      setDeleteFailure(null);
      setDeleting(project);
    } else {
      if (!online || actions.archive.isPending) return;
      const recoverFocus = () => {
        if (document.activeElement !== document.body) return;
        const target =
          document.getElementById(`project-more-${project.id}`) ??
          document.getElementById("project-archived-toggle") ??
          document.getElementById("projects-heading");
        target?.focus({ preventScroll: true });
      };
      const request = actions.archive.mutateAsync({
        project,
        archived: op === "archive",
        retry: () => command(op, project),
      });
      requestAnimationFrame(recoverFocus);
      void request
        .catch(setFailure)
        .finally(() => requestAnimationFrame(recoverFocus));
    }
  }
  function pin(project: ProjectDto) {
    if (!online || actions.pin.isPending) return;
    setFailure(null);
    const focus = () => {
      if (document.activeElement === document.body)
        document
          .getElementById(`project-pin-${project.id}`)
          ?.focus({ preventScroll: true });
    };
    const request = actions.pin.mutateAsync({
      project,
      pinned: !project.pinned,
      retry: () => pin(project),
    });
    requestAnimationFrame(focus);
    void request.catch(setFailure).finally(() => requestAnimationFrame(focus));
  }
  async function save(input: ProjectCreateInput, replaceOnCreate = false) {
    const existing = editor?.project;
    const saved = await actions.save.mutateAsync({ id: existing?.id, input });
    setEditor(null);
    if (!existing) {
      const path = `/projects/${saved.id}`;
      if (replaceOnCreate) router.replace(path);
      else router.push(path);
    } else
      requestAnimationFrame(() =>
        (
          document.getElementById(`project-more-${existing.id}`) ??
          document.getElementById("projects-heading")
        )?.focus(),
      );
  }
  return {
    actions,
    online,
    editor,
    setEditor,
    deleting,
    setDeleting,
    failure,
    deleteFailure,
    setDeleteFailure,
    command,
    pin,
    save,
    router,
  };
}
type Interaction = ReturnType<typeof useProjectInteraction>;
function ProjectDialogs({
  interaction,
  actorId,
  options,
  detail = false,
  dismissSearchCreate,
}: {
  interaction: Interaction;
  actorId: string;
  options: ProjectListDto;
  detail?: boolean;
  dismissSearchCreate?(): void;
}) {
  const t = useTranslations("Projects");
  const errors = useTranslations("ProjectErrors");
  const { deleting, actions, online } = interaction;
  const editor = interaction.editor ?? (dismissSearchCreate ? {} : null);
  const cancel = useRef<HTMLButtonElement>(null);
  const restoreCreateFocus = useRef(false);
  const canArchiveDeleting =
    deleting?.permissions.archive && deleting.status === "ACTIVE";
  async function remove() {
    if (!deleting || !online || actions.remove.isPending) return;
    interaction.setDeleteFailure(null);
    try {
      await actions.remove.mutateAsync({ project: deleting });
      interaction.setDeleting(null);
      if (!detail)
        requestAnimationFrame(() =>
          document.getElementById("projects-heading")?.focus(),
        );
    } catch (error) {
      interaction.setDeleteFailure(error);
    }
  }
  return (
    <>
      {editor && (
        <ProjectForm
          key={editor.project?.id ?? "create"}
          project={editor.project}
          actorId={actorId}
          options={options}
          onClose={() => {
            interaction.setEditor(null);
            if (dismissSearchCreate) {
              restoreCreateFocus.current = true;
              dismissSearchCreate();
            }
          }}
          onCloseAutoFocus={(event) => {
            if (!restoreCreateFocus.current) return;
            restoreCreateFocus.current = false;
            const create = document.getElementById("project-new");
            const target =
              create && !create.matches(":disabled")
                ? create
                : document.getElementById("projects-heading");
            if (target) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
          }}
          onSave={(input) =>
            interaction.save(input, Boolean(dismissSearchCreate))
          }
          pending={actions.save.isPending}
          offline={!online}
        />
      )}
      <Sheet
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open && !actions.remove.isPending) interaction.setDeleting(null);
        }}
        trigger={<span hidden />}
        title={t("deleteTitle")}
        description={t("deleteDescription")}
        closeLabel={t("close")}
        initialFocusRef={cancel}
      >
        {deleting && (
          <div className={styles.form}>
            <p dir="auto">
              <bdi>{deleting.name}</bdi>
            </p>
            {Boolean(interaction.deleteFailure) && (
              <div role="alert" className={styles.errorText}>
                <p>{errors(projectErrorKey(interaction.deleteFailure))}</p>
                {canArchiveDeleting && (
                  <Button
                    variant="secondary"
                    disabled={!online || actions.archive.isPending}
                    onClick={() => {
                      void actions.archive
                        .mutateAsync({ project: deleting, archived: true })
                        .then(() => {
                          interaction.setDeleting(null);
                          requestAnimationFrame(() => {
                            if (document.activeElement === document.body)
                              (
                                document.getElementById(
                                  "project-archived-toggle",
                                ) ?? document.getElementById("projects-heading")
                              )?.focus({ preventScroll: true });
                          });
                        })
                        .catch(interaction.setDeleteFailure);
                    }}
                  >
                    {t("archiveInstead")}
                  </Button>
                )}
              </div>
            )}
            {!online && (
              <p role="status" className={styles.notice}>
                {t("offline")}
              </p>
            )}
            <div className={styles.formActions}>
              <Button
                ref={cancel}
                variant="ghost"
                disabled={actions.remove.isPending}
                onClick={() => interaction.setDeleting(null)}
              >
                {t("cancel")}
              </Button>
              <Button
                variant="danger"
                id="project-delete-confirm"
                disabled={!online}
                loading={actions.remove.isPending}
                onClick={() => void remove()}
              >
                {t("deleteConfirm")}
              </Button>
            </div>
          </div>
        )}
      </Sheet>
    </>
  );
}

export function ProjectsScreen({
  actorId,
  initialData,
}: {
  actorId: string;
  initialData: ProjectListDto;
}) {
  const t = useTranslations("Projects");
  const errors = useTranslations("ProjectErrors");
  const locale = useLocale();
  const formatter = useFormatter();
  const name = usePersonName();
  const { search, setFilters } = useFilterUrl();
  const type = search.get("type");
  const filters: ProjectListInput = {
    mine: search.get("mine") === "true",
    departmentId: search.get("departmentId") || undefined,
    type: type === "EVENT" || type === "STANDARD" ? type : undefined,
  };
  const query = useProjects(actorId, initialData, filters);
  const hidden = hidesCachedContent(query.error);
  const data = hidden ? undefined : query.data;
  const interaction = useProjectInteraction(actorId, initialData);
  const createFromSearch = search.get("new") === "1";
  const loading = useDelayedLoading(query.isPending || query.isFetching);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const filtered = Boolean(
    filters.mine || filters.departmentId || filters.type,
  );
  const projects = data?.projects ?? [];
  const active = projects.filter((project) => project.status === "ACTIVE");
  const archived = projects.filter((project) => project.status === "ARCHIVED");
  function row(project: ProjectDto) {
    const isEvent = project.type === "EVENT";
    return (
      <li
        key={project.id}
        id={`project-row-${project.id}`}
        className={styles.projectRow}
      >
        <ProjectMark />
        <div className={styles.projectIdentity}>
          <Link className={styles.projectLink} href={`/projects/${project.id}`}>
            <bdi>{project.name}</bdi>
          </Link>
          <div className={styles.meta}>
            <span>
              {t("ownerLabel")} <bdi>{name(project.owner)}</bdi>
            </span>
            {isEvent && (
              <span>
                {t("types.EVENT")}
                {project.eventDate && (
                  <>
                    {" "}
                    ·{" "}
                    <bdi>
                      {formatter.dateTime(
                        calendarDateToStorage(project.eventDate),
                        {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                          timeZone: "UTC",
                          numberingSystem: "latn",
                        },
                      )}
                    </bdi>
                  </>
                )}
              </span>
            )}
            <span>{t("openTasks", { count: project.metrics.open })}</span>
          </div>
        </div>
        <div className={styles.rowMetrics}>
          <ProjectProgress project={project} />
          <ProjectHealth project={project} />
        </div>
        <div className={styles.rowActions}>
          <ProjectPin
            project={project}
            disabled={!interaction.online}
            onPin={interaction.pin}
          />
          <ProjectMenu
            project={project}
            disabled={!interaction.online}
            onAction={interaction.command}
          />
        </div>
      </li>
    );
  }
  return (
    <section className={styles.screen} aria-labelledby="projects-heading">
      <header className={styles.pageHeader}>
        <div>
          <p className={styles.eyebrow}>{t("workspace")}</p>
          <h1 id="projects-heading" tabIndex={-1}>
            {t("title")}
          </h1>
          <p className={styles.intro}>{t("intro")}</p>
        </div>
        <Button
          id="project-new"
          variant="secondary"
          disabled={!interaction.online || hidden}
          onClick={() => interaction.setEditor({})}
        >
          {t("newProject")}
        </Button>
      </header>
      <Offline offline={!interaction.online} />
      {!hidden && (
        <div className={styles.toolbar}>
          <ProjectsFilters
            filters={filters}
            options={initialData}
            onApply={(value) => setFilters(value)}
          />
          {filtered && (
            <Button variant="ghost" onClick={() => setFilters({})}>
              {t("clearFilters")}
            </Button>
          )}
          {loading && data && (
            <span role="status" className={styles.subtle}>
              {t("loading")}
            </span>
          )}
        </div>
      )}
      {!hidden && filtered && (
        <div className={styles.filterChips}>
          {filters.departmentId && (
            <Chip
              onRemove={() =>
                setFilters({ ...filters, departmentId: undefined })
              }
              removeLabel={t("removeFilter", { name: t("filter.department") })}
            >
              <bdi>
                {initialData.departments.find(
                  (item) => item.id === filters.departmentId,
                )?.[locale === "ar" ? "nameAr" : "nameEn"] ??
                  t("filter.department")}
              </bdi>
            </Chip>
          )}
          {filters.type && (
            <Chip
              onRemove={() => setFilters({ ...filters, type: undefined })}
              removeLabel={t("removeFilter", { name: t("filter.type") })}
            >
              {t(`types.${filters.type}`)}
            </Chip>
          )}
          {filters.mine && (
            <Chip
              onRemove={() => setFilters({ ...filters, mine: false })}
              removeLabel={t("removeFilter", { name: t("filter.mine") })}
            >
              {t("filter.mine")}
            </Chip>
          )}
        </div>
      )}
      {query.isError && (
        <ReadProblem error={query.error} retry={() => void query.refetch()} />
      )}
      {Boolean(interaction.failure) && (
        <p className={styles.errorText} role="alert">
          {errors(projectErrorKey(interaction.failure))}
        </p>
      )}
      {loading && !data && (
        <div id="projects-loading">
          <Skeleton kind="row" label={t("loading")} />
        </div>
      )}
      {data && projects.length === 0 && (
        <EmptyState
          headingLevel={2}
          title={t(filtered ? "noResults" : "emptyTitle")}
          description={t(
            filtered ? "noResultsDescription" : "emptyDescription",
          )}
          action={
            filtered ? (
              <Button onClick={() => setFilters({})}>
                {t("clearFilters")}
              </Button>
            ) : undefined
          }
        />
      )}
      {data && projects.length > 0 && (
        <div id="project-active-list" className={styles.projectList}>
          {active.some((project) => project.pinned) && (
            <SectionHeader
              title={t("pinned")}
              count={active.filter((project) => project.pinned).length}
            />
          )}
          <ul className={styles.rows}>
            {active.filter((project) => project.pinned).map(row)}
          </ul>
          {active.some((project) => !project.pinned) && (
            <SectionHeader
              title={t("active")}
              count={active.filter((project) => !project.pinned).length}
            />
          )}
          <ul className={styles.rows}>
            {active.filter((project) => !project.pinned).map(row)}
          </ul>
          {archived.length > 0 && (
            <div className={styles.archivedSection}>
              <h2>
                <button
                  id="project-archived-toggle"
                  className={styles.archiveToggle}
                  aria-expanded={archivedOpen}
                  onClick={() => setArchivedOpen(!archivedOpen)}
                >
                  <Archive size={18} aria-hidden="true" />
                  {t("archived")} <bdi>{archived.length}</bdi>
                  <DirectionalIcon
                    name={archivedOpen ? "chevron-left" : "chevron-right"}
                    size={16}
                  />
                </button>
              </h2>
              {archivedOpen && (
                <ul className={styles.rows}>{archived.map(row)}</ul>
              )}
            </div>
          )}
        </div>
      )}
      {!hidden && (
        <ProjectDialogs
          interaction={interaction}
          actorId={actorId}
          options={initialData}
          dismissSearchCreate={
            createFromSearch
              ? () => {
                  const next = new URLSearchParams(search.toString());
                  next.delete("new");
                  interaction.router.replace(
                    `/projects${next.size ? `?${next}` : ""}`,
                    { scroll: false },
                  );
                }
              : undefined
          }
        />
      )}
    </section>
  );
}

export function ProjectScreen({
  actorId,
  initialData,
  initialView,
  options,
}: {
  actorId: string;
  initialData: ProjectDetailDto;
  initialView: ProjectView;
  options: ProjectListDto;
}) {
  const t = useTranslations("Projects");
  const boardText = useTranslations("ProjectBoard");
  const captureText = useTranslations("Capture");
  const capture = useCapture();
  const statusText = useTranslations("Ui.status");
  const errors = useTranslations("ProjectErrors");
  const locale = useLocale();
  const formatter = useFormatter();
  const name = usePersonName();
  const { search, setFilters } = useFilterUrl();
  const due = search.get("due");
  const filters: ProjectTaskFilters = {
    ownerId: search.get("ownerId") || undefined,
    blocked: search.get("blocked") === "true",
    due:
      due === "OVERDUE" || due === "WEEK" || due === "LATER" ? due : undefined,
  };
  const preference = useProjectView(actorId, initialView);
  const boardVisible = preference.view === "BOARD";
  const list = useProject(actorId, initialData, filters, !boardVisible);
  const board = useProjectBoard(
    actorId,
    initialData.id,
    filters,
    undefined,
    boardVisible,
  );
  const query = boardVisible ? board : list;
  const data = boardVisible ? board.data?.project : list.data;
  const interaction = useProjectInteraction(actorId, options);
  const viewUnavailable = preference.pending || !interaction.online;
  const changeView = (value: ProjectView) => {
    if (!viewUnavailable) preference.setView(value);
  };
  const loading = useDelayedLoading(query.isPending || query.isFetching);
  const [collapsed, setCollapsed] = useState<string[]>(["DONE", "DROPPED"]);
  const filtered = Boolean(filters.ownerId || filters.due || filters.blocked);
  const project = data ?? initialData;
  const filteredOwner = project.people.find(
    (person) => person.id === filters.ownerId,
  );
  const isEvent = project.type === "EVENT";
  const isArchived = project.status === "ARCHIVED";
  const { setProjectScope } = capture;
  useEffect(() => {
    setProjectScope(isArchived ? null : project.id);
    return () => setProjectScope(null);
  }, [project.id, isArchived, setProjectScope]);
  const boardRevoked = boardVisible && board.data === null;
  if (boardRevoked || hidesCachedContent(query.error))
    return (
      <section className={styles.screen} aria-labelledby="projects-heading">
        <h1 id="projects-heading" tabIndex={-1}>
          {t("title")}
        </h1>
        <ReadProblem
          error={boardRevoked ? new ProjectApiError("NOT_FOUND") : query.error}
          retry={() => void query.refetch()}
        />
        <Link className={styles.backLink} href="/projects">
          {t("backToProjects")}
        </Link>
      </section>
    );
  return (
    <section
      className={styles.screen}
      aria-labelledby="projects-heading"
      data-board-view={boardVisible || undefined}
    >
      <Link className={styles.backLink} href="/projects">
        <DirectionalIcon name="arrow-left" size={18} />
        {t("backToProjects")}
      </Link>
      <header className={styles.detailHeader}>
        <div>
          <div className={styles.titleLine}>
            <ProjectMark />
            <h1 id="projects-heading" tabIndex={-1} dir="auto">
              {project.name}
            </h1>
          </div>
          <div className={styles.meta}>
            <span>
              {t("ownerLabel")} <bdi>{name(project.owner)}</bdi>
            </span>
            {isEvent && (
              <span>
                {t("types.EVENT")}
                {project.eventDate && (
                  <>
                    {" "}
                    ·{" "}
                    <bdi>
                      {formatter.dateTime(
                        calendarDateToStorage(project.eventDate),
                        {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                          timeZone: "UTC",
                          numberingSystem: "latn",
                        },
                      )}
                    </bdi>
                  </>
                )}
              </span>
            )}
            {isArchived && <span>{t("archived")}</span>}
          </div>
        </div>
        <div className={styles.rowActions}>
          {!isArchived && (
            <Button
              id="project-add-task"
              className={styles.captureAction}
              onClick={capture.open}
            >
              {captureText("open")}
            </Button>
          )}
          <ProjectPin
            project={project}
            disabled={!interaction.online}
            onPin={interaction.pin}
          />
          <ProjectMenu
            project={project}
            disabled={!interaction.online}
            onAction={interaction.command}
          />
        </div>
      </header>
      {project.description && (
        <p className={styles.description} dir="auto">
          {project.description}
        </p>
      )}
      {project.departments.length > 0 && (
        <div className={styles.filterChips}>
          {project.departments.map((department) => (
            <Chip key={department.id}>
              <bdi>
                {locale === "ar" ? department.nameAr : department.nameEn}
              </bdi>
            </Chip>
          ))}
        </div>
      )}
      <div className={styles.projectSummary}>
        <div>
          <ProjectProgress project={project} detail />
          <ProjectHealth project={project} />
        </div>
        <div id="project-people" className={styles.people}>
          <span>{t("people")}</span>
          <AvatarGroup
            names={project.people.map(name)}
            overflowLabel={t("morePeople", {
              count: Math.max(0, project.people.length - 3),
            })}
          />
        </div>
      </div>
      <Offline offline={!interaction.online} />
      {isArchived && (
        <p className={styles.notice}>
          <Archive aria-hidden="true" size={18} />
          {t("archivedDescription")}
        </p>
      )}
      <div className={styles.toolbar}>
        <h2 className={styles.workTitle}>{t("work")}</h2>
        <div
          className={styles.viewSwitch}
          role="group"
          aria-label={boardText("view")}
          aria-busy={preference.pending || undefined}
        >
          <Button
            variant="ghost"
            aria-pressed={!boardVisible}
            aria-disabled={viewUnavailable || undefined}
            data-project-view="LIST"
            onClick={() => changeView("LIST")}
          >
            {boardText("list")}
          </Button>
          <Button
            variant="ghost"
            aria-pressed={boardVisible}
            aria-disabled={viewUnavailable || undefined}
            data-project-view="BOARD"
            onClick={() => changeView("BOARD")}
          >
            {boardText("board")}
          </Button>
        </div>
        <ProjectWorkFilters
          filters={filters}
          project={initialData}
          onApply={(value) => setFilters(value)}
        />
        {filtered && (
          <Button variant="ghost" onClick={() => setFilters({})}>
            {t("clearFilters")}
          </Button>
        )}
        {loading && data && (
          <span role="status" className={styles.subtle}>
            {t("loading")}
          </span>
        )}
      </div>
      {Boolean(preference.error) && (
        <div className={styles.errorBox} role="alert">
          <p>{boardText("viewFailed")}</p>
          <Button onClick={preference.retry} disabled={!interaction.online}>
            {t("retry")}
          </Button>
        </div>
      )}
      {filtered && (
        <div className={styles.filterChips}>
          {filters.ownerId && (
            <Chip
              onRemove={() => setFilters({ ...filters, ownerId: undefined })}
              removeLabel={t("removeFilter", { name: t("filter.owner") })}
            >
              <bdi>
                {filteredOwner ? name(filteredOwner) : t("filter.owner")}
              </bdi>
            </Chip>
          )}
          {filters.due && (
            <Chip
              onRemove={() => setFilters({ ...filters, due: undefined })}
              removeLabel={t("removeFilter", { name: t("filter.due") })}
            >
              {t(`filter.${filters.due}`)}
            </Chip>
          )}
          {filters.blocked && (
            <Chip
              onRemove={() => setFilters({ ...filters, blocked: false })}
              removeLabel={t("removeFilter", { name: t("filter.blocked") })}
            >
              {t("filter.blocked")}
            </Chip>
          )}
        </div>
      )}
      {query.isError && (
        <ReadProblem error={query.error} retry={() => void query.refetch()} />
      )}
      {Boolean(interaction.failure) && (
        <p role="alert" className={styles.errorText}>
          {errors(projectErrorKey(interaction.failure))}
        </p>
      )}
      {loading && !data && (
        <div id="project-loading">
          <Skeleton kind="row" label={t("loading")} />
        </div>
      )}
      {boardVisible && board.data && (
        <ProjectBoard
          key={project.id}
          data={board.data}
          roster={options.owners}
          online={interaction.online}
        />
      )}
      {!boardVisible && data && (
        <div id="project-tasks" className={styles.taskSections}>
          {project.tasks.length === 0 && (
            <EmptyState
              headingLevel={2}
              title={t(filtered ? "noResults" : "noTasks")}
              description={t(
                filtered
                  ? "noResultsDescription"
                  : isArchived
                    ? "archivedDescription"
                    : "noTasksDescription",
              )}
              action={
                filtered ? (
                  <Button onClick={() => setFilters({})}>
                    {t("clearFilters")}
                  </Button>
                ) : undefined
              }
            />
          )}
          {statuses.map((status) => {
            const tasks = project.tasks.filter(
              (task) => task.status === status,
            );
            if (!tasks.length) return null;
            const closed = collapsed.includes(status);
            return (
              <section key={status} aria-label={statusText(status)}>
                <SectionHeader
                  title={statusText(status)}
                  count={tasks.length}
                  collapsed={closed}
                  onToggle={() =>
                    setCollapsed((current) =>
                      closed
                        ? current.filter((item) => item !== status)
                        : [...current, status],
                    )
                  }
                />
                {!closed && (
                  <ul className={styles.rows}>
                    {tasks.map((task) => {
                      const owner = project.people.find(
                        (person) => person.id === task.ownerId,
                      );
                      const hasPriority = task.priority !== "NORMAL";
                      return (
                        <li
                          key={task.id}
                          className={styles.taskRow}
                          data-task-id={task.id}
                        >
                          <StatusPill
                            status={task.status}
                            label={statusText(task.status)}
                          />
                          <div className={styles.taskContent}>
                            <Link
                              href={`/tasks/${encodeURIComponent(task.id)}`}
                              prefetch={false}
                              dir="auto"
                              className={styles.taskTitle}
                              data-closed={
                                task.status === "DONE" ||
                                task.status === "DROPPED" ||
                                undefined
                              }
                            >
                              {task.title}
                            </Link>
                            <div className={styles.meta}>
                              {owner && task.ownerId !== actorId && (
                                <bdi>{name(owner)}</bdi>
                              )}
                              {task.dueDate && (
                                <span>
                                  <CalendarDays aria-hidden="true" size={14} />
                                  <bdi>
                                    {formatter.dateTime(
                                      calendarDateToStorage(task.dueDate),
                                      {
                                        day: "numeric",
                                        month: "short",
                                        year: "numeric",
                                        timeZone: "Asia/Bahrain",
                                        numberingSystem: "latn",
                                      },
                                    )}
                                  </bdi>
                                  {task.dueTime && <bdi>{task.dueTime}</bdi>}
                                </span>
                              )}
                              {task.isBlocked && (
                                <span className={styles.blocked}>
                                  <OctagonPause size={14} aria-hidden="true" />
                                  {t("blocked")}
                                </span>
                              )}
                              {hasPriority && (
                                <span
                                  className={styles.priority}
                                  data-priority={task.priority}
                                >
                                  {t(
                                    task.priority === "URGENT"
                                      ? "urgent"
                                      : "highPriority",
                                  )}
                                </span>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
      <ProjectDialogs
        interaction={interaction}
        actorId={actorId}
        options={options}
        detail
      />
    </section>
  );
}
