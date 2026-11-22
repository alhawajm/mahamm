"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";
import { Button, Checkbox, Input } from "../../components/ui/controls";
import type {
  TaskChecklistAction,
  TaskChecklistItem,
} from "../../lib/task-detail";
import type { ActionProblem } from "../my-day/task-dialogs";
import styles from "./detail-content.module.css";

function ChecklistRow({
  item,
  editable,
  sortable,
  blocked,
  positions,
  move,
  toggle,
}: {
  item: TaskChecklistItem;
  editable: boolean;
  sortable: boolean;
  blocked: boolean;
  positions?: { up: boolean; down: boolean };
  move(offset: -1 | 1): void;
  toggle(done: boolean): void;
}) {
  const t = useTranslations("TaskDetail.checklist");
  const itemLabel = useId();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    isDragging,
    transform,
    transition,
  } = useSortable({ id: item.id, disabled: blocked || !sortable });

  return (
    <li
      ref={setNodeRef}
      className={styles.checklistItem}
      data-dragging={isDragging || undefined}
      style={{
        transform: transform
          ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
          : undefined,
        transition,
      }}
    >
      <Checkbox
        label={
          <bdi dir="auto" id={itemLabel}>
            {item.text}
          </bdi>
        }
        checked={item.done}
        disabled={!editable}
        onCheckedChange={(checked) => {
          if (!blocked) toggle(checked === true);
        }}
      />
      {sortable && (
        <div className={styles.checklistActions}>
          {positions && (
            <>
              <Button
                variant="ghost"
                className={styles.iconAction}
                aria-label={t("moveUp")}
                aria-describedby={itemLabel}
                aria-disabled={blocked || !positions.up}
                onClick={() => move(-1)}
              >
                <ArrowUp size={18} aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                className={styles.iconAction}
                aria-label={t("moveDown")}
                aria-describedby={itemLabel}
                aria-disabled={blocked || !positions.down}
                onClick={() => move(1)}
              >
                <ArrowDown size={18} aria-hidden="true" />
              </Button>
            </>
          )}
          <Button
            {...attributes}
            {...listeners}
            ref={setActivatorNodeRef}
            variant="ghost"
            className={styles.dragHandle}
            aria-label={t("dragItem", { item: item.text })}
            aria-roledescription={undefined}
            title={t("dragItem", { item: item.text })}
          >
            <GripVertical size={18} aria-hidden="true" />
          </Button>
        </div>
      )}
    </li>
  );
}

export function DetailChecklist({
  items,
  editable,
  online,
  busy,
  onAction,
}: {
  items: readonly TaskChecklistItem[];
  editable: boolean;
  online: boolean;
  busy: boolean;
  onAction(action: TaskChecklistAction): Promise<ActionProblem | undefined>;
}) {
  const t = useTranslations("TaskDetail.checklist");
  const errorText = useTranslations("MyDay");
  const headingId = useId();
  const inputId = useId();
  const listId = useId();
  const pending = useRef(false);
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<ActionProblem>();
  const [showMoveButtons, setShowMoveButtons] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      scrollBehavior: "auto",
    }),
  );
  const ids = items.map(({ id }) => id);
  const canEdit = editable && online;
  const blocked = !canEdit || busy;
  const done = items.filter((item) => item.done).length;
  const progress = t("progress", { done, total: items.length });

  async function update(action: TaskChecklistAction) {
    if (blocked || pending.current) return false;
    pending.current = true;
    setProblem(undefined);
    try {
      const failure = await onAction(action);
      setProblem(failure);
      return !failure;
    } catch {
      setProblem("couldNotSave");
      return false;
    } finally {
      pending.current = false;
    }
  }

  function move(from: number, to: number) {
    if (from < 0 || from === to || to < 0 || to >= ids.length) return;
    void update({ action: "REORDER", itemIds: arrayMove(ids, from, to) });
  }

  function dragEnd({ active, over }: DragEndEvent) {
    if (over)
      move(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
  }

  function announce(id: UniqueIdentifier, next: UniqueIdentifier = id) {
    const item = items.find((candidate) => candidate.id === id);
    const location = ids.indexOf(String(next));
    if (item && location >= 0)
      return t("dragPosition", {
        item: item.text,
        position: location + 1,
        count: ids.length,
      });
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitted = value;
    if (submitted.trim() && (await update({ action: "ADD", text: submitted })))
      setValue((current) => (current === submitted ? "" : current));
  }

  return (
    <section className={styles.detailSection} aria-labelledby={headingId}>
      <header className={styles.sectionHeading}>
        <h2 id={headingId}>{t("title")}</h2>
        {canEdit && items.length > 1 && (
          <Button
            variant="ghost"
            aria-expanded={showMoveButtons}
            aria-controls={listId}
            onClick={() => setShowMoveButtons((visible) => !visible)}
          >
            {t(showMoveButtons ? "finishReorder" : "reorder")}
          </Button>
        )}
      </header>
      {items.length > 0 && (
        <>
          <p className={styles.progressLabel}>{progress}</p>
          <div
            className={styles.progress}
            role="progressbar"
            aria-label={progress}
            aria-valuemin={0}
            aria-valuemax={items.length}
            aria-valuenow={done}
          >
            <span style={{ inlineSize: `${(done / items.length) * 100}%` }} />
          </div>
          <DndContext
            id={listId}
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={dragEnd}
            accessibility={{
              screenReaderInstructions: { draggable: t("dragInstructions") },
              announcements: {
                onDragStart: ({ active }) => announce(active.id),
                onDragOver: ({ active, over }) =>
                  over ? announce(active.id, over.id) : undefined,
                onDragEnd: ({ active, over }) =>
                  over ? announce(active.id, over.id) : t("dragCancelled"),
                onDragCancel: () => t("dragCancelled"),
              },
            }}
          >
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <ul id={listId} className={styles.checklist}>
                {items.map((item, index) => (
                  <ChecklistRow
                    key={item.id}
                    item={item}
                    editable={canEdit}
                    sortable={canEdit && items.length >= 2}
                    blocked={blocked}
                    positions={
                      showMoveButtons
                        ? { up: index > 0, down: index < items.length - 1 }
                        : undefined
                    }
                    move={(offset) => move(index, index + offset)}
                    toggle={(done) =>
                      void update({ action: "TOGGLE", itemId: item.id, done })
                    }
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        </>
      )}
      {editable && (
        <form className={styles.addItem} onSubmit={add}>
          <label htmlFor={inputId} className="sr-only">
            {t("newItem")}
          </label>
          <Input
            id={inputId}
            placeholder={t("newItem")}
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
          <Button type="submit" disabled={blocked || !value.trim()}>
            {t("add")}
          </Button>
        </form>
      )}
      {problem && (
        <p className={styles.problem} role="alert">
          {errorText(problem)}
        </p>
      )}
    </section>
  );
}
