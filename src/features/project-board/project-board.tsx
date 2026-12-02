"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { GripVertical } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import * as Popover from "radix-ui/popover";
import { useId, useRef, useState } from "react";
import { StatusPill } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { useToast } from "../../components/ui/overlays";
import {
  BOARD_STATUS_ORDER,
  boardMoveAction,
  boardStatusSchema,
  type BoardMoveRequest,
  type BoardStatus,
  type ProjectBoardDto,
} from "../../lib/project-board";
import type { ProjectPerson } from "../../lib/projects";
import { taskStatusInputSchema } from "../../lib/task-lifecycle";
import type { TaskDto } from "../../lib/tasks";
import { todayInBusinessTz } from "../../lib/time";
import { MyDayApiError } from "../my-day/data";
import { TaskActionSheet, type ActionProblem } from "../my-day/task-dialogs";
import { formatDate, requiresForm, type FormCommand } from "../my-day/task-row";
import { useMoveBoardTask } from "./data";
import {
  boardCollision,
  boardKeyboardCoordinates,
  type BoardDragData,
} from "./drag";
import styles from "./project-board.module.css";

type CardTask = TaskDto & { status: BoardStatus };
type Move = { task: CardTask; to: BoardStatus };
type Draft = Move & { form: FormCommand | "WIP" };

function CardContent({
  task,
  owner,
  today,
  overlay = false,
}: {
  task: CardTask;
  owner?: ProjectPerson;
  today: string;
  overlay?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("MyDay");
  const detail = useTranslations("TaskDetail");
  const ownerName = owner
    ? locale === "ar"
      ? owner.nameAr?.trim() || owner.nameEn
      : owner.nameEn
    : undefined;
  const date = task.dueDate;
  const priority = task.priority === "HIGH" || task.priority === "URGENT";
  return (
    <div className={styles.cardContent}>
      {overlay ? (
        <bdi className={styles.title} dir="auto">
          {task.title}
        </bdi>
      ) : (
        <Link
          className={styles.title}
          data-task-open=""
          href={"/tasks/" + encodeURIComponent(task.id)}
          prefetch={false}
        >
          <bdi dir="auto">{task.title}</bdi>
        </Link>
      )}
      <div className={styles.taskMeta}>
        {ownerName && <bdi dir="auto">{ownerName}</bdi>}
        {date && (
          <time dateTime={date}>
            {today === date
              ? t("today")
              : formatDate(date, locale, { day: "numeric", month: "short" })}
          </time>
        )}
        {task.isBlocked && (
          <span className={styles.blocked}>{t("blocked")}</span>
        )}
        {priority && (
          <span className={styles.priority}>
            {t(`priority.${task.priority}`)}
          </span>
        )}
        {task.isPrivate && <span>{detail("private")}</span>}
      </div>
    </div>
  );
}

function BoardCard({
  task,
  owner,
  today,
  destinations,
  disabled,
  onMove,
}: {
  task: CardTask;
  owner?: ProjectPerson;
  today: string;
  destinations: BoardStatus[];
  disabled: boolean;
  onMove(move: Move): void;
}) {
  const t = useTranslations("ProjectBoard");
  const status = useTranslations("Ui.status");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const board: BoardDragData = { from: task.status, destinations };
  const canMove = destinations.length > 0;
  const { attributes, listeners, setActivatorNodeRef, setNodeRef, isDragging } =
    useDraggable({
      id: task.id,
      data: { board },
      disabled: disabled || !canMove,
    });
  const moveLabel = t("moveTask", { task: task.title });
  return (
    <li
      ref={setNodeRef}
      className={styles.card}
      data-board-task={task.id}
      data-lifted={isDragging || undefined}
    >
      <CardContent task={task} owner={owner} today={today} />
      {canMove && (
        <Popover.Root
          open={open && !disabled && !isDragging}
          onOpenChange={setOpen}
        >
          <Popover.Trigger asChild>
            <Button
              {...attributes}
              {...listeners}
              ref={setActivatorNodeRef}
              className={styles.handle}
              variant="ghost"
              disabled={disabled}
              aria-label={moveLabel}
              title={moveLabel}
              data-board-drag-handle=""
              data-board-move=""
            >
              <GripVertical size={18} strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="end"
              sideOffset={6}
              dir={locale === "ar" ? "rtl" : "ltr"}
              aria-label={moveLabel}
              className={styles.moveOptions}
            >
              {destinations.map((to) => (
                <Button
                  key={to}
                  variant="ghost"
                  className={styles.option}
                  data-board-destination={to}
                  onClick={() => {
                    setOpen(false);
                    onMove({ task, to });
                  }}
                >
                  {status(to)}
                </Button>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </li>
  );
}

function Lane({
  status,
  tasks,
  allowed,
  people,
  moves,
  today,
  disabled,
  onMove,
}: {
  status: BoardStatus;
  tasks: CardTask[];
  allowed: boolean;
  people: ReadonlyMap<string, ProjectPerson>;
  moves: ReadonlyMap<string, BoardStatus[]>;
  today: string;
  disabled: boolean;
  onMove(move: Move): void;
}) {
  const t = useTranslations("ProjectBoard");
  const label = useTranslations("Ui.status")(status);
  const headingId = useId();
  const recent = status === "DONE";
  const { isOver, setNodeRef } = useDroppable({ id: status });
  return (
    <section
      ref={setNodeRef}
      className={styles.lane}
      aria-labelledby={headingId}
      data-board-lane={status}
      data-drop-target={(allowed && isOver) || undefined}
    >
      <header className={styles.laneHeader}>
        <h3 id={headingId} tabIndex={-1}>
          <StatusPill status={status} label={label} />
        </h3>
        {recent && <p>{t("recentDone")}</p>}
      </header>
      {tasks.length ? (
        <ul className={styles.cards}>
          {tasks.map((task) => (
            <BoardCard
              key={task.id}
              task={task}
              owner={people.get(task.ownerId)}
              today={today}
              destinations={moves.get(task.id) ?? []}
              disabled={disabled}
              onMove={onMove}
            />
          ))}
        </ul>
      ) : (
        <p className={styles.emptyLane}>{t("emptyLane")}</p>
      )}
    </section>
  );
}

function errorKey(error: unknown): ActionProblem {
  if (!navigator.onLine) return "offline";
  if (error instanceof MyDayApiError) {
    if (error.status === 409) return "changed";
    if ([401, 403, 404].includes(error.status)) return "noAccess";
  }
  return "couldNotSave";
}

export function ProjectBoard({
  data,
  roster,
  online,
}: {
  data: ProjectBoardDto;
  roster: ProjectPerson[];
  online: boolean;
}) {
  const t = useTranslations("ProjectBoard");
  const statusText = useTranslations("Ui.status");
  const common = useTranslations("MyDay");
  const locale = useLocale();
  const toast = useToast();
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const [picked, setPicked] = useState<string>();
  const [visibleLane, setVisibleLane] = useState<BoardStatus>("TODO");
  const [draft, setDraft] = useState<Draft>();
  const receipts = useRef(0);
  const mutation = useMoveBoardTask(data.actorId, data.project.id);
  const today = todayInBusinessTz(new Date(data.now));
  const people = new Map(
    [...roster, ...data.project.people].map((person) => [person.id, person]),
  );
  const moves = new Map(
    data.moves.map(({ taskId, destinations }) => [taskId, destinations]),
  );
  const tasks = data.project.tasks.filter(
    (task): task is CardTask =>
      boardStatusSchema.safeParse(task.status).success,
  );
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const active = picked ? byId.get(picked) : undefined;
  const disabled = !online || mutation.isPending;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: boardKeyboardCoordinates }),
  );

  function area(status: BoardStatus) {
    return viewport.current?.querySelector<HTMLElement>(
      '[data-board-lane="' + status + '"]',
    );
  }
  function restoreFocus(task: CardTask, status: BoardStatus) {
    requestAnimationFrame(() => {
      const movedCard = root.current?.querySelector(
        '[data-board-task="' + CSS.escape(task.id) + '"]',
      );
      const opener = movedCard?.querySelector<HTMLElement>("[data-task-open]");
      const handle = movedCard?.querySelector<HTMLElement>(
        "[data-board-drag-handle]:enabled",
      );
      (handle ?? opener ?? area(status)?.querySelector("h3"))?.focus();
    });
  }
  async function commit(
    { task, to }: Move,
    command: BoardMoveRequest["command"],
  ): Promise<ActionProblem | undefined> {
    if (!online) return "offline";
    if (busy.current) return "changed";
    busy.current = true;
    try {
      await mutation.mutateAsync({
        task,
        input: { taskId: task.id, from: task.status, to, command },
      });
      toast({ message: t("moved", { status: statusText(to) }) });
    } catch (error) {
      if (
        command.action === "START" &&
        !command.startAnyway &&
        error instanceof MyDayApiError &&
        error.code === "WIP_LIMIT"
      ) {
        setDraft({ task, to, form: "WIP" });
        return;
      }
      return errorKey(error);
    } finally {
      busy.current = false;
    }
    setDraft(undefined);
    restoreFocus(task, to);
  }
  async function quickMove(move: Move, command: BoardMoveRequest["command"]) {
    const request = ++receipts.current;
    const failure = await commit(move, command);
    if (!failure || request !== receipts.current) return;
    restoreFocus(move.task, move.task.status);
    toast({
      tone: "error",
      message: common(failure),
      action:
        failure === "couldNotSave"
          ? {
              label: common("retry"),
              onClick: () => void quickMove(move, command),
            }
          : undefined,
    });
  }
  function pickMove(move: Move) {
    if (disabled || !moves.get(move.task.id)?.includes(move.to)) return;
    const action = boardMoveAction(move.task.status, move.to);
    if (!action) return;
    if (requiresForm(action)) {
      setDraft({ ...move, form: action });
      return;
    }
    void quickMove(move, { action });
  }
  function dragStart({ active }: DragStartEvent) {
    if (typeof active.id === "string") setPicked(active.id);
  }
  function dragEnd({ active, over }: DragEndEvent) {
    setPicked(undefined);
    if (typeof active.id !== "string") return;
    const task = byId.get(active.id);
    if (!task) return;
    const target = boardStatusSchema.safeParse(over?.id);
    if (target.success && moves.get(task.id)?.includes(target.data))
      pickMove({ task, to: target.data });
    else restoreFocus(task, task.status);
  }
  function syncVisibleLane() {
    if (!viewport.current) return;
    const rtl = locale === "ar";
    const viewportRect = viewport.current.getBoundingClientRect();
    const edge = rtl ? viewportRect.right : viewportRect.left;
    let distance = Infinity;
    let closest: BoardStatus = "TODO";
    for (const status of BOARD_STATUS_ORDER) {
      const bounds = area(status)?.getBoundingClientRect();
      if (!bounds) continue;
      const candidate = Math.abs((rtl ? bounds.right : bounds.left) - edge);
      if (candidate < distance) {
        closest = status;
        distance = candidate;
      }
    }
    setVisibleLane(closest);
  }
  const titleFor = (id: string | number) =>
    byId.get(String(id))?.title ?? t("task");

  return (
    <div
      ref={root}
      className={styles.board}
      data-project-board=""
      data-board-dragging={picked ? "true" : undefined}
    >
      <label className={styles.jump}>
        <span>{t("jump")}</span>
        <select
          value={visibleLane}
          onChange={(event) => {
            const value = boardStatusSchema.parse(event.currentTarget.value);
            setVisibleLane(value);
            area(value)?.scrollIntoView({ block: "nearest", inline: "start" });
          }}
        >
          {BOARD_STATUS_ORDER.map((status) => (
            <option key={status} value={status}>
              {statusText(status)}
            </option>
          ))}
        </select>
      </label>
      <DndContext
        id={"project-board-" + data.project.id}
        sensors={sensors}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        collisionDetection={boardCollision}
        onDragStart={dragStart}
        onDragEnd={dragEnd}
        onDragCancel={() => {
          setPicked(undefined);
          if (active) restoreFocus(active, active.status);
        }}
        onDragOver={({ activatorEvent, over }) => {
          const target = boardStatusSchema.safeParse(over?.id);
          if (activatorEvent.type === "keydown" && target.success)
            area(target.data)?.scrollIntoView({
              block: "nearest",
              inline: "nearest",
            });
        }}
        accessibility={{
          restoreFocus: false,
          screenReaderInstructions: { draggable: t("dragInstructions") },
          announcements: {
            onDragStart: ({ active }) =>
              t("picked", { task: titleFor(active.id) }),
            onDragOver: ({ over }) => {
              const target = boardStatusSchema.safeParse(over?.id);
              return target.success
                ? t("over", { status: statusText(target.data) })
                : t("noTarget");
            },
            onDragEnd: () => t("dragFinished"),
            onDragCancel: () => t("cancelled"),
          },
        }}
      >
        <div ref={viewport} className={styles.lanes} onScroll={syncVisibleLane}>
          {BOARD_STATUS_ORDER.map((status) => (
            <Lane
              key={status}
              status={status}
              tasks={tasks.filter((task) => task.status === status)}
              people={people}
              moves={moves}
              allowed={
                active ? Boolean(moves.get(active.id)?.includes(status)) : false
              }
              today={today}
              disabled={disabled}
              onMove={pickMove}
            />
          ))}
        </div>
        <DragOverlay dropAnimation={null}>
          {active && (
            <div className={styles.dragPreview} aria-hidden="true">
              <CardContent
                task={active}
                owner={people.get(active.ownerId)}
                today={today}
                overlay
              />
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {draft && (
        <TaskActionSheet
          actorId={data.actorId}
          task={draft.task}
          day={{
            today,
            holidays: [],
            people: roster.filter(({ active }) => active),
          }}
          command={draft.form}
          online={online}
          busy={mutation.isPending}
          onClose={() => {
            setDraft(undefined);
            restoreFocus(draft.task, draft.task.status);
          }}
          onSubmit={async (input) => {
            const command = taskStatusInputSchema.safeParse(input);
            return command.success ? commit(draft, command.data) : "changed";
          }}
        />
      )}
    </div>
  );
}
