"use client";

import * as Dialog from "radix-ui/dialog";
import * as Toast from "radix-ui/toast";
import { X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "./basic-controls";
import styles from "./overlays.module.css";

type SheetProps = {
  trigger: ReactNode;
  title: ReactNode;
  description: ReactNode;
  closeLabel: string;
  closeIcon?: ReactNode;
  children: ReactNode;
  variant?: "sheet" | "panel" | "detail" | "fullscreen-panel";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
  onCloseAutoFocus?: (event: Event) => void;
};

/** shadcn Sheet/Dialog pattern; the handle adds phone-only drag dismissal. */
export function Sheet({
  trigger,
  title,
  description,
  closeLabel,
  closeIcon,
  children,
  variant = "sheet",
  open: controlledOpen,
  onOpenChange,
  initialFocusRef,
  onCloseAutoFocus,
}: SheetProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const dragStart = useRef<number | null>(null);
  const distance = useRef(0);
  const open = controlledOpen ?? internalOpen;
  function change(next: boolean) {
    setInternalOpen(next);
    onOpenChange?.(next);
  }
  function resetDrag() {
    dragStart.current = null;
    distance.current = 0;
    content.current?.style.removeProperty("--sheet-drag");
  }
  return (
    <Dialog.Root open={open} onOpenChange={change}>
      <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content
          ref={content}
          className={styles.sheet}
          data-variant={variant}
          onEscapeKeyDown={(event) => {
            // Radix receives Escape during document capture, before the child.
            const handler =
              event.target instanceof Element &&
              event.target.closest("[data-handles-escape]");
            if (handler && content.current?.contains(handler))
              event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            opener.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
            if (initialFocusRef?.current) {
              event.preventDefault();
              initialFocusRef.current.focus({ preventScroll: true });
            }
          }}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event);
            if (event.defaultPrevented) return;
            const target = opener.current?.isConnected
              ? opener.current
              : variant === "detail"
                ? (document.querySelector<HTMLElement>("[data-my-day-list]") ??
                  document.getElementById("main-content"))
                : null;
            if (target) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
          }}
        >
          <div
            data-sheet-handle
            className={styles.handle}
            aria-hidden="true"
            onPointerDown={(event) => {
              if (event.pointerType === "mouse" || !event.isPrimary) return;
              dragStart.current = event.clientY;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (dragStart.current === null) return;
              distance.current = Math.max(0, event.clientY - dragStart.current);
              content.current?.style.setProperty(
                "--sheet-drag",
                `${distance.current}px`,
              );
            }}
            onPointerUp={() => {
              const dismiss = distance.current >= 80;
              resetDrag();
              if (dismiss) change(false);
            }}
            onPointerCancel={resetDrag}
          >
            <span />
          </div>
          <header className={styles.header}>
            <div>
              <Dialog.Title className={styles.title}>{title}</Dialog.Title>
              <Dialog.Description className={styles.description}>
                {description}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button variant="ghost" aria-label={closeLabel}>
                {closeIcon ?? <X aria-hidden="true" size={20} />}
              </Button>
            </Dialog.Close>
          </header>
          <div className={styles.body}>{children}</div>
          <ToastModalHost />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SidePanel(props: Omit<SheetProps, "variant">) {
  return <Sheet {...props} variant="panel" />;
}

type ToastMessage = {
  message: string;
  action?: { label: string; onClick: () => void };
  tone?: "neutral" | "error";
  duration?: number;
  keepOpenOnAction?: boolean;
};
type ToastScope = "capture";
export interface ToastHandle {
  dismiss(): void;
  update(message: ToastMessage): void;
}
const ToastContext = createContext<
  ((message: ToastMessage, scope?: ToastScope) => ToastHandle) | null
>(null);
const mutedToast: ToastHandle = { dismiss() {}, update() {} };

const ToastHostContext = createContext<
  ((host: HTMLElement | null) => (() => void) | undefined) | null
>(null);

/** Keep feedback and its actions inside an open modal's focus/accessibility scope. */
function ToastModalHost() {
  const attach = useContext(ToastHostContext);
  return <div ref={attach ?? undefined} />;
}

/** One toast at a time; Radix pauses its five-second clock while focused/hovered. */
export function ToastProvider({
  children,
  viewportLabel,
  closeLabel,
  mutedScope,
}: {
  children: ReactNode;
  viewportLabel: string;
  closeLabel: string;
  mutedScope?: ToastScope;
}) {
  const [queue, setQueue] = useState<
    (ToastMessage & { id: number; revision: number; scope?: ToastScope })[]
  >([]);
  const [previousMutedScope, setPreviousMutedScope] = useState(mutedScope);
  if (previousMutedScope !== mutedScope) {
    setPreviousMutedScope(mutedScope);
    // Discard old actions rather than restarting their Undo window on exit.
    if (mutedScope)
      setQueue((previous) =>
        previous.filter(({ scope }) => scope !== mutedScope),
      );
  }
  const muteRef = useRef(mutedScope);
  useLayoutEffect(() => {
    muteRef.current = mutedScope;
  }, [mutedScope]);
  const sequence = useRef(0);
  const [hosts, setHosts] = useState<HTMLElement[]>([]);
  const attachHost = useCallback((host: HTMLElement | null) => {
    if (!host) return;
    setHosts((previous) => [...previous, host]);
    return () =>
      setHosts((previous) => previous.filter((entry) => entry !== host));
  }, []);
  const viewport = useRef<HTMLOListElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const current = mutedScope
    ? queue.find(({ scope }) => scope !== mutedScope)
    : queue[0];
  const toastViewport = (
    <Toast.Viewport
      ref={viewport}
      className={styles.viewport}
      label={viewportLabel}
    />
  );
  const restoreFocus = useCallback(() => {
    // Leave the region before removing its final item. Radix pauses timers while
    // focus is inside; restoring the invoking control also resumes the next toast.
    if (
      viewport.current?.contains(document.activeElement) &&
      returnFocus.current?.isConnected
    )
      returnFocus.current.focus({ preventScroll: true });
    if (viewport.current?.contains(document.activeElement)) {
      // A touch gesture may start with body focused, or a sheet's submit button
      // may already be removed. Keep the region from retaining a paused timer.
      const previousTabIndex = document.body.getAttribute("tabindex");
      document.body.setAttribute("tabindex", "-1");
      document.body.focus({ preventScroll: true });
      if (previousTabIndex === null) document.body.removeAttribute("tabindex");
      else document.body.setAttribute("tabindex", previousTabIndex);
    }
  }, []);
  const dismiss = useCallback(
    (id: number) => {
      restoreFocus();
      setQueue((previous) => previous.filter((entry) => entry.id !== id));
    },
    [restoreFocus],
  );
  const enqueue = useCallback(
    (message: ToastMessage, scope?: ToastScope): ToastHandle => {
      if (scope && scope === muteRef.current) return mutedToast;
      const id = ++sequence.current;
      if (
        document.activeElement instanceof HTMLElement &&
        !viewport.current?.contains(document.activeElement)
      )
        returnFocus.current = document.activeElement;
      setQueue((previous) => [
        ...previous,
        { ...message, id, revision: 0, scope },
      ]);
      return {
        dismiss: () => {
          if (!scope || scope !== muteRef.current) dismiss(id);
        },
        update: (next) => {
          if (scope && scope === muteRef.current) return;
          restoreFocus();
          setQueue((previous) =>
            previous.map((entry) =>
              entry.id === id
                ? { ...next, id, revision: entry.revision + 1, scope }
                : entry,
            ),
          );
        },
      };
    },
    [dismiss, restoreFocus],
  );
  return (
    <ToastContext.Provider value={enqueue}>
      <ToastHostContext.Provider value={attachHost}>
        <Toast.Provider
          duration={5000}
          label={viewportLabel}
          swipeDirection="down"
        >
          {children}
          {current && (
            <Toast.Root
              key={`${current.id}:${current.revision}`}
              open
              duration={current.duration ?? 5000}
              className={styles.toast}
              data-tone={current.tone}
              onOpenChange={(next) => {
                if (!next) dismiss(current.id);
              }}
            >
              <Toast.Title className={styles.toastMessage}>
                {current.message}
              </Toast.Title>
              {current.action && (
                <Toast.Action altText={current.action.label} asChild>
                  <Button
                    variant="ghost"
                    onClick={(event) => {
                      if (current.keepOpenOnAction) event.preventDefault();
                      current.action?.onClick();
                    }}
                  >
                    {current.action.label}
                  </Button>
                </Toast.Action>
              )}
              <Toast.Close asChild>
                <Button variant="ghost" aria-label={closeLabel}>
                  <X size={18} aria-hidden="true" />
                </Button>
              </Toast.Close>
            </Toast.Root>
          )}
          {hosts.length
            ? createPortal(toastViewport, hosts[hosts.length - 1])
            : toastViewport}
        </Toast.Provider>
      </ToastHostContext.Provider>
    </ToastContext.Provider>
  );
}

export function useToast(scope?: ToastScope) {
  const enqueue = useContext(ToastContext);
  return useMemo(() => {
    if (!enqueue) throw new Error("ToastProvider is required.");
    return (message: ToastMessage) => enqueue(message, scope);
  }, [enqueue, scope]);
}
