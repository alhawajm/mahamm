"use client";

import * as Dialog from "radix-ui/dialog";
import * as Toast from "radix-ui/toast";
import { X } from "lucide-react";
import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "./controls";
import styles from "./overlays.module.css";

type SheetProps = {
  trigger: ReactNode;
  title: string;
  description: string;
  closeLabel: string;
  children: ReactNode;
  variant?: "sheet" | "panel";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
};

/** shadcn Sheet/Dialog pattern; the handle adds phone-only drag dismissal. */
export function Sheet({
  trigger,
  title,
  description,
  closeLabel,
  children,
  variant = "sheet",
  open: controlledOpen,
  onOpenChange,
  initialFocusRef,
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
            if (opener.current?.isConnected) {
              event.preventDefault();
              opener.current.focus({ preventScroll: true });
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
                <X aria-hidden="true" size={20} />
              </Button>
            </Dialog.Close>
          </header>
          <div className={styles.body}>{children}</div>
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
};
const ToastContext = createContext<((message: ToastMessage) => void) | null>(
  null,
);

/** One toast at a time; Radix pauses its five-second clock while focused/hovered. */
export function ToastProvider({
  children,
  viewportLabel,
  closeLabel,
}: {
  children: ReactNode;
  viewportLabel: string;
  closeLabel: string;
}) {
  const [queue, setQueue] = useState<(ToastMessage & { id: number })[]>([]);
  const sequence = useRef(0);
  const viewport = useRef<HTMLOListElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const current = queue[0];
  function dismiss(id: number) {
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
    setQueue((previous) => previous.filter((entry) => entry.id !== id));
  }
  function enqueue(message: ToastMessage) {
    const id = ++sequence.current;
    if (
      document.activeElement instanceof HTMLElement &&
      !viewport.current?.contains(document.activeElement)
    )
      returnFocus.current = document.activeElement;
    setQueue((previous) => [...previous, { ...message, id }]);
  }
  return (
    <ToastContext.Provider value={enqueue}>
      <Toast.Provider
        duration={5000}
        label={viewportLabel}
        swipeDirection="down"
      >
        {children}
        {current && (
          <Toast.Root
            key={current.id}
            open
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
                  onClick={() => {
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
        <Toast.Viewport
          ref={viewport}
          className={styles.viewport}
          label={viewportLabel}
        />
      </Toast.Provider>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const enqueue = useContext(ToastContext);
  if (!enqueue) throw new Error("ToastProvider is required.");
  return enqueue;
}
