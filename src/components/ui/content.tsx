"use client";

import {
  useMemo,
  useRef,
  useState,
  type MouseEventHandler,
  type PointerEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import * as AvatarPrimitive from "radix-ui/avatar";
import * as ContextMenu from "radix-ui/context-menu";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  Eye,
  Flag,
  Inbox,
  OctagonPause,
} from "lucide-react";
import { DirectionalIcon } from "../directional-icon";
import { Button } from "./basic-controls";
import styles from "./content.module.css";

const statuses = [
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "DONE",
  "DROPPED",
] as const;
export type Status = (typeof statuses)[number];
export type StatusLabels = Readonly<Record<Status, string>>;
const statusIcons = {
  TODO: Circle,
  IN_PROGRESS: CircleDot,
  IN_REVIEW: Eye,
  DONE: CircleCheck,
  DROPPED: CircleX,
};
const statusClasses: Record<Status, string> = {
  TODO: styles.todo,
  IN_PROGRESS: styles.progress,
  IN_REVIEW: styles.review,
  DONE: styles.done,
  DROPPED: styles.dropped,
};

function initials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  return [words[0], words.length > 1 ? words[words.length - 1] : undefined]
    .filter((word): word is string => Boolean(word))
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
}

type AvatarPerson = {
  name: string;
  userId?: string;
};

export function Avatar({ name, userId }: AvatarPerson) {
  const label = name.trim();
  return (
    <AvatarPrimitive.Root
      key={userId}
      className={styles.avatar}
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    >
      {userId && (
        <AvatarPrimitive.Image
          className={styles.avatarImage}
          src={`/api/team/${encodeURIComponent(userId)}/avatar`}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
      )}
      <AvatarPrimitive.Fallback aria-hidden="true">
        <bdi>{initials(name) || "·"}</bdi>
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

export function AvatarGroup({
  people,
  overflowLabel,
}: {
  people: readonly AvatarPerson[];
  overflowLabel: string;
}) {
  const overflow = Math.max(0, people.length - 3);
  return (
    <div className={styles.avatarGroup}>
      {people.slice(0, 3).map(({ name, userId }, index) => (
        <Avatar
          key={userId ?? `${name}-${index}`}
          name={name}
          userId={userId}
        />
      ))}
      {overflow > 0 && (
        <span className={styles.avatar} role="img" aria-label={overflowLabel}>
          <bdi aria-hidden="true">+{overflow}</bdi>
        </span>
      )}
    </div>
  );
}

export function StatusPill({
  status,
  label,
}: {
  status: Status;
  label: string;
}) {
  const Icon = statusIcons[status];
  return (
    <span className={`${styles.statusPill} ${statusClasses[status]}`}>
      <Icon aria-hidden="true" size={16} strokeWidth={1.75} />
      <span>{label}</span>
    </span>
  );
}

export function StatusGlyph({
  status,
  label,
}: {
  status: Status;
  label: string;
}) {
  const Icon = statusIcons[status];
  return (
    <span role="img" aria-label={label} className={statusClasses[status]}>
      <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
    </span>
  );
}

export interface StatusButtonProps {
  status: Status;
  labels: StatusLabels;
  menuLabel: string;
  disabled?: boolean;
  choices?: readonly Status[];
  startupAction?: string;
  onCycle?: () => void;
  onChange?: (status: Status) => void;
}

export function StatusButton({
  status,
  labels,
  menuLabel,
  disabled,
  choices,
  startupAction,
  onCycle,
  onChange,
}: StatusButtonProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const touch = useRef<{
    id: number;
    x: number;
    y: number;
    time: number;
  } | null>(null);
  const skipTouchClick = useRef(false);
  const glyph = useMemo(() => {
    const Icon = statusIcons[status];
    return <Icon aria-hidden="true" size={22} strokeWidth={1.75} />;
  }, [status]);
  const hasMenu = Boolean(
    onChange && (choices === undefined || choices.length),
  );
  const cycle = () => {
    if (disabled || trigger.current?.matches(":disabled") || menuOpen) return;
    if (onCycle) onCycle();
    else if (choices === undefined)
      onChange?.(statuses[(statuses.indexOf(status) + 1) % statuses.length]);
  };
  function trackTouch(event: PointerEvent<HTMLButtonElement>) {
    skipTouchClick.current = false;
    touch.current =
      event.isPrimary &&
      event.pointerType === "touch" &&
      !event.currentTarget.matches(":disabled")
        ? {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            time: event.timeStamp,
          }
        : null;
  }
  function moved(event: PointerEvent<HTMLButtonElement>) {
    const start = touch.current;
    return Boolean(
      start &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10,
    );
  }
  function releaseTouch(event: PointerEvent<HTMLButtonElement>) {
    const start = touch.current;
    if (
      start?.id !== event.pointerId ||
      event.currentTarget.matches(":disabled") ||
      moved(event) ||
      event.timeStamp - start.time >= 700 ||
      !event.currentTarget.contains(
        document.elementFromPoint(event.clientX, event.clientY),
      )
    ) {
      touch.current = null;
      return;
    }
    // A browser can omit the compatibility click after a menu or dialog closes.
    touch.current = null;
    skipTouchClick.current = true;
    cycle();
  }
  return (
    <ContextMenu.Root
      open={menuOpen}
      onOpenChange={(open) => {
        if (open && trigger.current?.matches(":disabled")) return;
        if (open) {
          touch.current = null;
          skipTouchClick.current = true;
        }
        setMenuOpen(open);
      }}
    >
      <ContextMenu.Trigger asChild disabled={disabled || !hasMenu}>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          size="lg"
          className={`${styles.statusButton} ${statusClasses[status]}`}
          aria-label={labels[status]}
          aria-description={hasMenu ? menuLabel : undefined}
          aria-haspopup={hasMenu ? "menu" : undefined}
          aria-keyshortcuts={hasMenu ? "Shift+F10" : undefined}
          title={hasMenu ? menuLabel : labels[status]}
          disabled={disabled || (!onCycle && !hasMenu)}
          data-startup-task-action={startupAction}
          suppressHydrationWarning={Boolean(startupAction)}
          onPointerDown={trackTouch}
          onPointerMove={(event) => {
            if (moved(event)) touch.current = null;
          }}
          onPointerUp={releaseTouch}
          onPointerCancel={() => {
            touch.current = null;
          }}
          onClick={(event) => {
            if (event.detail !== 0 && skipTouchClick.current) {
              skipTouchClick.current = false;
              return;
            }
            cycle();
          }}
        >
          {glyph}
        </Button>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={styles.statusMenu}
          aria-label={menuLabel}
        >
          {statuses.map((value) => {
            const ItemIcon = statusIcons[value];
            return (
              <ContextMenu.Item
                key={value}
                className={styles.statusMenuItem}
                disabled={
                  disabled ||
                  !onChange ||
                  (choices !== undefined && !choices.includes(value))
                }
                onSelect={(event) => {
                  if (trigger.current?.matches(":disabled")) {
                    event.preventDefault();
                    return;
                  }
                  onChange?.(value);
                }}
              >
                <ItemIcon
                  className={statusClasses[value]}
                  aria-hidden="true"
                  size={18}
                  strokeWidth={1.75}
                />
                <span>{labels[value]}</span>
                {value === status && <Check aria-hidden="true" size={16} />}
              </ContextMenu.Item>
            );
          })}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

const taskActionIcons = {
  start: <CircleDot aria-hidden="true" size={18} />,
  complete: <Check aria-hidden="true" size={18} />,
  schedule: <CalendarDays aria-hidden="true" size={18} />,
};

export interface TaskRowProps {
  title: string;
  status: Status;
  labels: StatusLabels;
  menuLabel: string;
  meta?: ReactNode;
  owner?: string;
  ownerId?: string;
  selected?: boolean;
  blockedLabel?: string;
  priorityLabel?: string;
  workingLabel?: string | false;
  statusChoices?: readonly Status[];
  disabled?: boolean;
  compactActions?: boolean;
  startupActions?: { cycle?: string; start?: string; complete?: string };
  actionMenu?: ReactNode;
  href?: string;
  onCycle?: () => void;
  onStatusChange?: (status: Status) => void;
  onStart?: () => void;
  onComplete?: () => void;
  onSchedule?: () => void;
  startLabel?: string;
  completeLabel?: string;
  scheduleLabel?: string;
}

export function TaskRow({
  title,
  status,
  labels,
  menuLabel,
  meta,
  owner,
  ownerId,
  selected,
  blockedLabel,
  priorityLabel,
  workingLabel,
  statusChoices,
  disabled,
  compactActions,
  startupActions,
  actionMenu,
  href,
  onCycle,
  onStatusChange,
  onStart,
  onComplete,
  onSchedule,
  startLabel,
  completeLabel,
  scheduleLabel,
}: TaskRowProps) {
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    rtl: boolean;
  } | null>(null);
  const swiped = useRef(false);
  const [swipe, setSwipe] = useState<{
    offset: number;
    towardEnd: boolean;
  } | null>(null);
  const canSchedule = Boolean(onSchedule && scheduleLabel);
  const actionsDisabled = (row: HTMLDivElement) =>
    disabled || row.closest("fieldset:disabled") !== null;
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.isPrimary) swiped.current = false;
    if (
      actionsDisabled(event.currentTarget) ||
      event.pointerType !== "touch" ||
      !event.isPrimary ||
      (!onComplete && !canSchedule) ||
      !(event.target instanceof Element)
    )
      return;
    const interactive = event.target.closest("button,a,input,select,textarea");
    if (interactive && !interactive.hasAttribute("data-task-open")) return;
    gesture.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      rtl: getComputedStyle(event.currentTarget).direction === "rtl",
    };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    const delta = event.clientX - current.x;
    const vertical = event.clientY - current.y;
    if (
      actionsDisabled(event.currentTarget) ||
      Math.abs(vertical) > Math.max(12, Math.abs(delta))
    ) {
      gesture.current = null;
      setSwipe(null);
      return;
    }
    if (Math.abs(delta) > 8) {
      event.currentTarget.setPointerCapture(event.pointerId);
      swiped.current = true;
      const towardEnd = (current.rtl ? -delta : delta) > 0;
      setSwipe(
        (towardEnd ? onComplete : canSchedule)
          ? { offset: Math.max(-112, Math.min(112, delta)), towardEnd }
          : null,
      );
    }
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    gesture.current = null;
    setSwipe(null);
    if (
      !current ||
      current.id !== event.pointerId ||
      actionsDisabled(event.currentTarget)
    )
      return;
    const delta = event.clientX - current.x;
    if (Math.abs(delta) < 64 || Math.abs(event.clientY - current.y) > 32)
      return;
    const towardEnd = (current.rtl ? -delta : delta) > 0;
    if (towardEnd && onComplete) {
      swiped.current = true;
      onComplete();
    } else if (!towardEnd && canSchedule) {
      swiped.current = true;
      onSchedule?.();
    }
  };
  const arabicTitle = /\p{Script=Arabic}/u.test(title);
  const inProgress = status === "IN_PROGRESS";
  const working = inProgress && workingLabel !== false;
  const hasMetadata = Boolean(meta || blockedLabel || priorityLabel || working);
  const titleClass = [
    styles.taskTitle,
    arabicTitle && styles.arabicText,
    status === "DROPPED" && !arabicTitle && styles.struckTitle,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={styles.taskShell}>
      {swipe && (
        <div
          aria-hidden="true"
          className={styles.swipeReveal}
          data-toward-end={swipe.towardEnd}
        >
          <span>
            {swipe.towardEnd ? <Check size={16} /> : <CalendarDays size={16} />}
            {swipe.towardEnd ? (completeLabel ?? labels.DONE) : scheduleLabel}
          </span>
        </div>
      )}
      <div
        className={styles.taskRow}
        data-selected={selected || undefined}
        data-working={working || undefined}
        data-status={status}
        data-dragging={swipe !== null || undefined}
        data-compact-actions={compactActions || undefined}
        style={
          swipe ? { transform: `translateX(${swipe.offset}px)` } : undefined
        }
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={() => {
          gesture.current = null;
          setSwipe(null);
        }}
      >
        <StatusButton
          status={status}
          labels={labels}
          menuLabel={menuLabel}
          choices={statusChoices}
          disabled={disabled}
          startupAction={startupActions?.cycle}
          onCycle={onCycle}
          onChange={onStatusChange}
        />
        <div className={styles.taskBody}>
          {href ? (
            <Link
              href={href}
              prefetch={false}
              className={styles.taskOpen}
              data-task-open=""
              title={title}
              onClick={(event) => {
                if (swiped.current && event.detail !== 0) {
                  event.preventDefault();
                  swiped.current = false;
                }
              }}
            >
              <bdi dir="auto" className={titleClass}>
                {title}
              </bdi>
            </Link>
          ) : (
            <bdi dir="auto" className={titleClass}>
              {title}
            </bdi>
          )}
          {hasMetadata && (
            <div className={styles.taskMeta}>
              {meta}
              {working && (
                <span className={styles.workingLabel}>
                  {workingLabel || labels.IN_PROGRESS}
                </span>
              )}
              {priorityLabel && (
                <span className={styles.priorityLabel}>
                  <Flag aria-hidden="true" size={14} />
                  <span>{priorityLabel}</span>
                </span>
              )}
              {blockedLabel && (
                <span className={styles.blockedLabel}>
                  <OctagonPause aria-hidden="true" size={14} />
                  <span>{blockedLabel}</span>
                </span>
              )}
            </div>
          )}
        </div>
        {owner && <Avatar name={owner} userId={ownerId} />}
        {(onStart || onComplete || canSchedule || actionMenu) && (
          <div className={styles.taskActions}>
            {onStart && (
              <Button
                type="button"
                variant="ghost"
                size="lg"
                className={styles.taskQuickAction}
                aria-label={startLabel || labels.IN_PROGRESS}
                title={startLabel || labels.IN_PROGRESS}
                disabled={disabled}
                data-startup-task-action={startupActions?.start}
                suppressHydrationWarning={Boolean(startupActions?.start)}
                onClick={onStart}
              >
                {taskActionIcons.start}
              </Button>
            )}
            {onComplete && (
              <Button
                type="button"
                variant="ghost"
                size="lg"
                className={styles.taskQuickAction}
                aria-label={completeLabel || labels.DONE}
                title={completeLabel || labels.DONE}
                disabled={disabled}
                data-startup-task-action={startupActions?.complete}
                suppressHydrationWarning={Boolean(startupActions?.complete)}
                onClick={onComplete}
              >
                {taskActionIcons.complete}
              </Button>
            )}
            {canSchedule && (
              <Button
                type="button"
                variant="ghost"
                size="lg"
                className={styles.taskQuickAction}
                aria-label={scheduleLabel}
                title={scheduleLabel}
                disabled={disabled}
                onClick={onSchedule}
              >
                {taskActionIcons.schedule}
              </Button>
            )}
            {actionMenu}
          </div>
        )}
      </div>
    </div>
  );
}

export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={[styles.card, className].filter(Boolean).join(" ")}>
      {children}
    </div>
  );
}

export function SectionHeader({
  title,
  count,
  collapsed = false,
  onToggle,
  action,
}: {
  title: string;
  count?: number;
  collapsed?: boolean;
  onToggle?: () => void;
  action?: ReactNode;
}) {
  const content = (
    <>
      <span>{title}</span>
      {count !== undefined && (
        <bdi className={styles.sectionCount}>{count}</bdi>
      )}
    </>
  );
  return (
    <div className={styles.sectionHeader}>
      <h2 className={styles.sectionTitle}>
        {onToggle ? (
          <button
            type="button"
            className={styles.sectionToggle}
            aria-expanded={!collapsed}
            onClick={onToggle}
          >
            {collapsed ? (
              <DirectionalIcon
                name="chevron-right"
                aria-hidden="true"
                size={18}
              />
            ) : (
              <ChevronDown aria-hidden="true" size={18} />
            )}
            {content}
          </button>
        ) : (
          <span className={styles.sectionLabel}>{content}</span>
        )}
      </h2>
      {action}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  headingLevel = 3,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className={styles.emptyState}>
      <Inbox
        aria-hidden="true"
        className={styles.emptyIcon}
        size={40}
        strokeWidth={1.25}
      />
      <Heading>{title}</Heading>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function Skeleton({
  kind,
  label,
}: {
  kind: "row" | "tile" | "chart";
  label: string;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-busy="true"
      className={`${styles.skeleton} ${styles[`skeleton-${kind}`]}`}
    >
      <span aria-hidden="true" />
      <span aria-hidden="true" />
      <span aria-hidden="true" />
    </div>
  );
}

export function StatTile({
  label,
  value,
  delta,
  trend = "neutral",
  onClick,
}: {
  label: string;
  value: string | number;
  delta?: string;
  trend?: "up" | "down" | "neutral";
  onClick?: MouseEventHandler<HTMLButtonElement>;
}) {
  const content = (
    <>
      <span className={styles.statLabel}>{label}</span>
      <bdi className={styles.statValue}>{value}</bdi>
      {delta && (
        <span className={styles.statDelta}>
          {trend === "up" ? (
            <ArrowUp aria-hidden="true" size={14} />
          ) : trend === "down" ? (
            <ArrowDown aria-hidden="true" size={14} />
          ) : null}
          <span>{delta}</span>
        </span>
      )}
    </>
  );
  return onClick ? (
    <button type="button" className={styles.statTile} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={styles.statTile}>{content}</div>
  );
}

export function SegmentedProgress({
  total,
  done,
  progress,
  review,
  label,
  labels,
}: {
  total: number;
  done: number;
  progress: number;
  review: number;
  label: string;
  labels: { done: string; progress: string; review: string; todo: string };
}) {
  const finite = (value: number) =>
    Number.isFinite(value) ? Math.max(0, value) : 0;
  const maximum = finite(total);
  const completed = Math.min(maximum, finite(done));
  const inProgress = Math.min(maximum - completed, finite(progress));
  const inReview = Math.min(maximum - completed - inProgress, finite(review));
  const todo = Math.max(0, maximum - completed - inProgress - inReview);
  const parts = [
    { key: "done", count: completed, label: labels.done, Icon: CircleCheck },
    {
      key: "progress",
      count: inProgress,
      label: labels.progress,
      Icon: CircleDot,
    },
    { key: "review", count: inReview, label: labels.review, Icon: Eye },
    { key: "todo", count: todo, label: labels.todo, Icon: Circle },
  ] as const;
  return (
    <div className={styles.segmentedProgress}>
      <div className={styles.progressLabel}>{label}</div>
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-label={label}
        aria-valuetext={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={
          maximum > 0 ? Math.round((completed / maximum) * 100) : 0
        }
      >
        {parts.map((part) => (
          <span
            key={part.key}
            aria-hidden="true"
            className={styles[`segment-${part.key}`]}
            style={{
              flexBasis: `${maximum > 0 ? (part.count / maximum) * 100 : 0}%`,
            }}
          />
        ))}
      </div>
      <ul className={styles.progressLegend}>
        {parts.map(({ key, count, label: partLabel, Icon }) => (
          <li key={key}>
            <Icon aria-hidden="true" size={14} />
            <span>{partLabel}</span>
            <bdi>{count}</bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}
