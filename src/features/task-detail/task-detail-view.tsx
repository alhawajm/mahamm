"use client";

import {
  CheckCircle2,
  ChevronDown,
  Ellipsis,
  LockKeyhole,
  OctagonPause,
  Pencil,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import * as DropdownMenu from "radix-ui/dropdown-menu";
import { useDirection } from "radix-ui/direction";
import {
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { StatusPill } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { useToast } from "../../components/ui/overlays";
import { ignoreShortcut, taskShortcut } from "../../lib/keyboard-shortcuts";
import type {
  TaskChecklistAction,
  TaskCommentInput,
  TaskDetailDto,
  TaskDetailPerson,
} from "../../lib/task-detail";
import { BUSINESS_TZ } from "../../lib/time";
import type { MyDayAction } from "../my-day/data";
import {
  TaskActionSheet,
  type ActionProblem,
  type BlockReasonEditorProps,
} from "../my-day/task-dialogs";
import {
  formatDate,
  personName,
  requiresForm,
  taskCommands,
  type FormCommand,
  type TaskCommand,
} from "../my-day/task-row";
import { useShortcutPreference } from "../search/keyboard-preference";
import { DetailActivity } from "./detail-activity";
import { DetailAttachments } from "./detail-attachments";
import { DetailChecklist } from "./detail-checklist";
import {
  DetailConfirmation,
  DetailPropertiesSheet,
  DetailTextEditor,
  type SaveTaskPatch,
} from "./detail-fields";
import { DetailMarkdown } from "./detail-markdown";
import {
  emptyMentionDraft,
  mentionIds,
  MentionTextarea,
} from "./detail-mentions";
import { DetailRecurrence } from "./detail-recurrence";
import styles from "./task-detail-view.module.css";

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

type FormResult = Promise<ActionProblem | undefined>;
type Dialog =
  FormCommand | "WIP" | "properties" | "privacy" | "delete" | "repeat";

export type TaskDetailViewProps = {
  detail: TaskDetailDto;
  blockIntent?: boolean;
  titleId?: string;
  online: boolean;
  pending: boolean;
  onPatch: SaveTaskPatch;
  onAction(input: MyDayAction): Promise<ActionProblem | "wipLimit" | undefined>;
  onDelete(): FormResult;
  onDuplicate(): void;
  onChecklist(action: TaskChecklistAction): FormResult;
  onComment(input: TaskCommentInput): FormResult;
};

type MoreAction = "duplicate" | "privacy" | "DROP" | "delete" | "repeat";
type MenuOption<Key extends string> = {
  key: Key;
  label: string;
  danger?: boolean;
};

function ActionMenu<Key extends string>({
  label,
  trigger,
  options,
  onSelect,
}: {
  label: string;
  trigger: ReactNode;
  options: readonly MenuOption<Key>[];
  onSelect(key: Key): void;
}) {
  const dir = useDirection();
  return (
    <DropdownMenu.Root dir={dir}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={styles.menu}
          align="start"
          sideOffset={4}
          aria-label={label}
        >
          {options.map((option) => (
            <DropdownMenu.Item
              className={styles.menuItem}
              data-danger={option.danger || undefined}
              key={option.key}
              onSelect={() => requestAnimationFrame(() => onSelect(option.key))}
            >
              {option.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Moment({
  value,
  withTime = false,
}: {
  value: string;
  withTime?: boolean;
}) {
  const locale = useLocale();
  const formatter = new Intl.DateTimeFormat(
    locale === "ar" ? "ar-BH" : "en-GB",
    {
      dateStyle: "medium",
      ...(withTime ? { timeStyle: "short" } : {}),
      timeZone: BUSINESS_TZ,
      numberingSystem: "latn",
      calendar: "gregory",
    },
  );
  return <time dateTime={value}>{formatter.format(new Date(value))}</time>;
}

function Property({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PersonName({ person }: { person: TaskDetailPerson }) {
  const locale = useLocale();
  return <bdi dir="auto">{personName(person, locale)}</bdi>;
}

function TaskProperties({ detail }: { detail: TaskDetailDto }) {
  const t = useTranslations("TaskDetail");
  const locale = useLocale();
  const { task, owner, requester, helpers, project, reviewer } = detail;
  const showReviewer = reviewer && task.status === "IN_REVIEW";
  return (
    <dl className={styles.properties}>
      <Property name={t("owner")}>
        <PersonName person={owner} />
      </Property>
      <Property name={t("requester")}>
        <PersonName person={requester} />
      </Property>
      <Property name={t("helpers")}>
        {helpers.length ? (
          <ul className={styles.names}>
            {helpers.map((person) => (
              <li key={person.id}>
                <PersonName person={person} />
              </li>
            ))}
          </ul>
        ) : (
          t("none")
        )}
      </Property>
      <Property name={t("project")}>
        {project ? <bdi dir="auto">{project.name}</bdi> : t("noProject")}
      </Property>
      <Property name={t("dueDate")}>
        {task.dueDate ? (
          <>
            <time dateTime={task.dueDate}>
              {formatDate(task.dueDate, locale, { dateStyle: "medium" })}
            </time>
            {task.dueTime && (
              <>
                {" "}
                · <bdi>{task.dueTime}</bdi>
              </>
            )}
          </>
        ) : (
          t("noDate")
        )}
      </Property>
      <Property name={t("priority")}>
        <span data-priority={task.priority}>
          {t(`priorities.${task.priority}`)}
        </span>
      </Property>
      <Property name={t("created")}>
        <Moment value={task.createdAt} />
      </Property>
      {showReviewer && reviewer && (
        <Property name={t("reviewer")}>
          <PersonName person={reviewer} />
        </Property>
      )}
    </dl>
  );
}

function BlockReason({
  id,
  inputRef,
  disabled,
  onChange,
  people,
}: BlockReasonEditorProps) {
  const [draft, setDraft] = useState(emptyMentionDraft);
  return (
    <MentionTextarea
      id={id}
      draft={draft}
      inputRef={inputRef}
      people={people}
      disabled={disabled}
      required
      onChange={(next) => {
        setDraft(next);
        onChange(next.text, mentionIds(next));
      }}
    />
  );
}

function nextWorkflowAction(actions: readonly TaskCommand[], blocked: boolean) {
  if (actions.includes("APPROVE")) return "APPROVE";
  if (actions.includes("REOPEN")) return "REOPEN";
  if (blocked && actions.includes("UNBLOCK")) return "UNBLOCK";
  if (actions.includes("START")) return "START";
  if (actions.includes("COMPLETE")) return "COMPLETE";
  return undefined;
}

function WorkflowButton({
  command,
  variant = "primary",
  disabled,
  onAction,
}: {
  command: TaskCommand;
  variant?: "primary" | "secondary";
  disabled: boolean;
  onAction(command: TaskCommand): void;
}) {
  const t = useTranslations("MyDay");
  return (
    <Button
      variant={variant}
      disabled={disabled}
      onClick={() => onAction(command)}
    >
      {t(`action.${command}`)}
    </Button>
  );
}

export function TaskDetailView({
  detail,
  blockIntent = false,
  titleId,
  online,
  pending,
  onPatch,
  onAction,
  onDelete,
  onDuplicate,
  onChecklist,
  onComment,
}: TaskDetailViewProps) {
  const t = useTranslations("TaskDetail");
  const common = useTranslations("MyDay");
  const ui = useTranslations("Ui");
  const toast = useToast();
  const hydrated = useSyncExternalStore(subscribe, clientReady, serverReady);
  const { enabled: shortcutsEnabled } = useShortcutPreference();
  const { task, owner, permissions, closedBy } = detail;
  const canOpenRepeat =
    task.acceptance === "ACCEPTED" && task.ownerId === detail.actor.id;
  const [editing, setEditing] = useState<"title" | "description" | null>(null);
  const titleEdit = useRef<HTMLButtonElement>(null);
  const descriptionEdit = useRef<HTMLButtonElement>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const disabled = !hydrated || !online || pending || editing !== null;
  const actions = taskCommands({
    status: task.status,
    isBlocked: task.isBlocked,
    canTransition: permissions.transition,
    canReview: permissions.review,
    canSchedule: false,
    canHandOver: false,
  });
  const [dialog, setDialog] = useState<Dialog | null>(
    blockIntent && owner.id === detail.actor.id && actions.includes("BLOCK")
      ? "BLOCK"
      : null,
  );
  if (dialog === "repeat" && !canOpenRepeat) setDialog(null);
  const primary = nextWorkflowAction(actions, task.isBlocked);
  const closed = task.status === "DONE" || task.status === "DROPPED";
  const mentionPeople = task.isPrivate
    ? []
    : detail.people.filter(
        (person) => person.active && person.id !== detail.actor.id,
      );
  const statusMenu: MenuOption<TaskCommand>[] = actions
    .filter((action) => action !== "DROP")
    .map((action) => ({
      key: action,
      label: common(`action.${action}`),
    }));
  const more: MenuOption<MoreAction>[] = [
    { key: "duplicate", label: t("duplicate") },
  ];
  if (canOpenRepeat) more.push({ key: "repeat", label: t("repeat.menu") });
  if (permissions.privacy)
    more.push({
      key: "privacy",
      label: t(task.isPrivate ? "makeShared" : "makePrivate"),
    });
  if (actions.includes("DROP"))
    more.push({
      key: "DROP",
      label: common("action.DROP"),
      danger: true,
    });
  if (permissions.delete)
    more.push({
      key: "delete",
      label: t("delete"),
      danger: true,
    });

  function closeEditor(field: "title" | "description") {
    setEditing(null);
    requestAnimationFrame(() => {
      const current = document.activeElement;
      if (!current || current === document.body) {
        (field === "title" ? titleEdit : descriptionEdit).current?.focus({
          preventScroll: true,
        });
      }
    });
  }

  async function writeAction(input: MyDayAction, fromForm = false): FormResult {
    if (!online) return "offline";
    if (submitting.current) return "changed";
    submitting.current = true;
    try {
      const failure = await onAction(input);
      if (failure === "wipLimit") {
        setDialog("WIP");
        return undefined;
      }
      if (!failure) {
        setDialog(null);
        toast({ message: common("saved") });
        return undefined;
      }
      if (fromForm) return failure;
      toast({
        message: common(failure),
        tone: "error",
        action:
          failure === "couldNotSave"
            ? {
                label: common("retry"),
                onClick: () => {
                  void writeAction(input);
                },
              }
            : undefined,
      });
      return failure;
    } finally {
      submitting.current = false;
    }
  }

  function perform(command: TaskCommand) {
    if (
      command === "SPLIT" ||
      disabled ||
      submitting.current ||
      !actions.includes(command)
    )
      return;
    if (requiresForm(command)) setDialog(command);
    else if (command === "START")
      void writeAction({ action: command, startAnyway: false });
    else void writeAction({ action: command });
  }
  function selectMore(action: MoreAction) {
    if (disabled || submitting.current) return;
    if (action === "repeat" && !canOpenRepeat) return;
    if (action === "duplicate") onDuplicate();
    else if (action === "DROP") perform(action);
    else setDialog(action);
  }

  function handleKeys(event: KeyboardEvent<HTMLElement>) {
    if (
      disabled ||
      dialog ||
      !shortcutsEnabled ||
      event.defaultPrevented ||
      ignoreShortcut(event.nativeEvent) ||
      !(event.target instanceof Element) ||
      !event.currentTarget.contains(event.target)
    )
      return;
    const command = taskShortcut(event, task.isBlocked);
    if (command && actions.includes(command)) {
      event.preventDefault();
      perform(command);
    }
  }

  const statusLabel = ui(`status.${task.status}`);
  const status = <StatusPill status={task.status} label={statusLabel} />;
  const reviewReturn = actions.includes("RETURN");
  const editingTitle = editing === "title";
  const editingDescription = editing === "description";
  const hasDescription =
    task.description || permissions.edit || editingDescription;
  const acceptsAttachments = task.acceptance === "ACCEPTED";
  const heading = (
    <h1 id={titleId} className={editingTitle ? "sr-only" : styles.title}>
      <bdi dir="auto">{task.title}</bdi>
    </h1>
  );
  const headerAction =
    editing || primary === "UNBLOCK" || primary === "REOPEN"
      ? undefined
      : primary;
  const canReopen = !editing && primary === "REOPEN";
  const propertiesOpen = dialog === "properties";
  const repeatOpen = dialog === "repeat" && canOpenRepeat;
  const confirmation =
    dialog === "privacy" || dialog === "delete" ? dialog : null;
  const workflowDialog =
    dialog === "properties" ||
    dialog === "privacy" ||
    dialog === "delete" ||
    dialog === "repeat"
      ? null
      : dialog;

  return (
    <article
      className={styles.detail}
      data-task-detail=""
      onKeyDown={handleKeys}
    >
      <header className={styles.header}>
        <div className={styles.headerMeta}>
          <div className={styles.meta}>
            {statusMenu.length > 0 ? (
              <ActionMenu
                label={ui("status.menu")}
                options={statusMenu}
                onSelect={perform}
                trigger={
                  <Button
                    variant="ghost"
                    className={styles.statusTrigger}
                    aria-label={`${statusLabel} · ${ui("status.menu")}`}
                    disabled={disabled}
                  >
                    {status}
                    <ChevronDown size={16} aria-hidden="true" />
                  </Button>
                }
              />
            ) : (
              status
            )}
            {task.isPrivate && (
              <span className={styles.private}>
                <LockKeyhole size={14} aria-hidden="true" />
                {t("private")}
              </span>
            )}
          </div>
          <ActionMenu
            label={t("more")}
            options={more}
            onSelect={selectMore}
            trigger={
              <Button
                ref={moreTrigger}
                variant="ghost"
                className={styles.icon}
                aria-label={t("more")}
                title={t("more")}
                disabled={disabled}
              >
                <Ellipsis size={20} aria-hidden="true" />
              </Button>
            }
          />
        </div>
        {editingTitle ? (
          <>
            {heading}
            <DetailTextEditor
              field="title"
              value={task.title}
              online={online}
              busy={pending}
              onPatch={onPatch}
              onClose={() => closeEditor("title")}
            />
          </>
        ) : (
          <div className={styles.titleRow}>
            {heading}
            {permissions.edit && (
              <Button
                ref={titleEdit}
                variant="ghost"
                className={styles.icon}
                aria-label={t("editTitle")}
                title={t("editTitle")}
                disabled={disabled}
                onClick={() => setEditing("title")}
              >
                <Pencil size={16} aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
        {headerAction && (
          <div className={styles.actions}>
            <WorkflowButton
              command={headerAction}
              disabled={disabled}
              onAction={perform}
            />
            {reviewReturn && (
              <WorkflowButton
                command="RETURN"
                variant="secondary"
                disabled={disabled}
                onAction={perform}
              />
            )}
          </div>
        )}
      </header>

      {task.isBlocked && (
        <div className={styles.banner} data-tone="blocked">
          <OctagonPause size={20} aria-hidden="true" />
          <div>
            <strong>
              {task.blockedSince
                ? t.rich("blockedSince", {
                    date: () => <Moment value={task.blockedSince!} withTime />,
                  })
                : t("blocked")}
            </strong>
            {task.blockedReason && <p dir="auto">{task.blockedReason}</p>}
            {!permissions.transition && (
              <p>
                {t.rich("blockedOwner", {
                  name: () => <PersonName person={owner} />,
                })}
              </p>
            )}
          </div>
          {editing === null && actions.includes("UNBLOCK") && (
            <WorkflowButton
              command="UNBLOCK"
              variant={primary === "UNBLOCK" ? "primary" : "secondary"}
              disabled={disabled}
              onAction={perform}
            />
          )}
        </div>
      )}
      {closed && (
        <div
          className={styles.banner}
          data-tone={task.status === "DONE" ? "done" : "dropped"}
        >
          {task.status === "DONE" ? (
            <CheckCircle2 size={20} aria-hidden="true" />
          ) : (
            <OctagonPause size={20} aria-hidden="true" />
          )}
          <div>
            <strong>
              {task.status === "DROPPED"
                ? t("dropped")
                : task.completedAt && closedBy
                  ? t.rich("completedBy", {
                      date: () => <Moment value={task.completedAt!} />,
                      name: () => <PersonName person={closedBy} />,
                    })
                  : task.completedAt
                    ? t.rich("completedOn", {
                        date: () => <Moment value={task.completedAt!} />,
                      })
                    : t("completed")}
            </strong>
            {task.dropReason && <p dir="auto">{task.dropReason}</p>}
          </div>
          {canReopen && (
            <WorkflowButton
              command="REOPEN"
              disabled={disabled}
              onAction={perform}
            />
          )}
        </div>
      )}

      <section
        className={styles.section}
        aria-labelledby="task-detail-properties"
      >
        <div className={styles.sectionHeading}>
          <h2 id="task-detail-properties">{t("properties")}</h2>
          {(permissions.edit || permissions.changeOwner) && (
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() => setDialog("properties")}
            >
              {t("editProperties")}
            </Button>
          )}
        </div>
        <TaskProperties detail={detail} />
      </section>

      <DetailChecklist
        items={detail.checklist}
        editable={permissions.edit}
        online={online}
        busy={pending || editing !== null}
        onAction={onChecklist}
      />

      {hasDescription && (
        <section
          className={styles.section}
          aria-labelledby="task-detail-description"
        >
          <div className={styles.sectionHeading}>
            <h2 id="task-detail-description">{t("description")}</h2>
            {permissions.edit && !editingDescription && (
              <Button
                ref={descriptionEdit}
                variant="ghost"
                disabled={disabled}
                onClick={() => setEditing("description")}
              >
                {task.description ? t("editDescription") : t("addDescription")}
              </Button>
            )}
          </div>
          {editingDescription ? (
            <DetailTextEditor
              field="description"
              value={task.description ?? ""}
              online={online}
              busy={pending}
              onPatch={onPatch}
              onClose={() => closeEditor("description")}
            />
          ) : (
            task.description && <DetailMarkdown text={task.description} />
          )}
        </section>
      )}

      {acceptsAttachments && (
        <DetailAttachments
          key={task.id}
          actorId={detail.actor.id}
          taskId={task.id}
          online={online}
          disabled={disabled}
        />
      )}

      <DetailActivity
        entries={detail.timeline}
        people={mentionPeople}
        canComment={permissions.comment}
        online={online}
        busy={pending || editing !== null}
        onComment={onComment}
      />

      {propertiesOpen && (
        <DetailPropertiesSheet
          detail={detail}
          online={online}
          busy={pending}
          onPatch={onPatch}
          onClose={() => setDialog(null)}
        />
      )}
      {repeatOpen && (
        <DetailRecurrence
          key={`${detail.actor.id}:${task.id}`}
          actorId={detail.actor.id}
          taskId={task.id}
          dueDate={task.dueDate}
          today={detail.today}
          online={online}
          busy={pending}
          opener={moreTrigger}
          onClose={() => setDialog(null)}
        />
      )}
      {confirmation && (
        <DetailConfirmation
          kind={confirmation}
          isPrivate={task.isPrivate}
          online={online}
          busy={pending}
          onSubmit={
            confirmation === "delete"
              ? onDelete
              : () => onPatch({ isPrivate: !task.isPrivate })
          }
          onClose={() => setDialog(null)}
        />
      )}
      {workflowDialog && (
        <TaskActionSheet
          key={workflowDialog}
          actorId={detail.actor.id}
          task={task}
          day={detail}
          command={workflowDialog}
          online={online}
          busy={pending}
          onSubmit={(input) => writeAction(input, true)}
          onClose={() => setDialog(null)}
          BlockReasonEditor={mentionPeople.length ? BlockReason : undefined}
          blockReasonPeople={mentionPeople}
        />
      )}
    </article>
  );
}
