"use client";

import { Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Button, Switch } from "../../components/ui/basic-controls";
import { Sheet } from "../../components/ui/overlays";
import {
  ignoreShortcut,
  navigationShortcuts,
} from "../../lib/keyboard-shortcuts";
import { maxSearchQueryLength } from "../../lib/search";
import { useCaptureControls } from "../capture/provider";
import { useShortcutPreference } from "./keyboard-preference";
import { remember } from "./recents";
import styles from "./workspace-search.module.css";

type SearchContents = typeof import("./search-contents").SearchContents;
let cachedSearchContents: SearchContents | null = null;

function SearchPanel({
  actorId,
  input,
  onNavigate,
  onHelp,
}: {
  actorId: string;
  input: RefObject<HTMLInputElement | null>;
  onNavigate(href: string): void;
  onHelp(): void;
}) {
  const t = useTranslations("Search");
  const { online } = useCaptureControls();
  const [value, setValue] = useState("");
  const [Contents, setContents] = useState(() => cachedSearchContents);
  const [attempt, retry] = useState(0);
  const [failedAttempt, setFailedAttempt] = useState<number | null>(null);
  const loaded = useRef(Contents);
  const composing = useRef(false);
  const selection = useRef<[number, number] | null>(null);

  const showContents = useCallback(() => {
    const contents = loaded.current;
    if (!contents || composing.current) return;
    const field = input.current;
    if (field && document.activeElement === field) {
      selection.current = [
        field.selectionStart ?? field.value.length,
        field.selectionEnd ?? field.value.length,
      ];
    }
    setContents(() => contents);
  }, [input]);

  useEffect(() => {
    if (loaded.current) return;
    let active = true;
    void import("./search-contents").then(
      ({ SearchContents }) => {
        cachedSearchContents = SearchContents;
        if (!active) return;
        loaded.current = SearchContents;
        showContents();
      },
      () => {
        if (active) setFailedAttempt(attempt);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, online, showContents]);

  const readyInput = useCallback(
    (field: HTMLInputElement | null) => {
      input.current = field;
      if (!field || !selection.current) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(...selection.current);
      selection.current = null;
    },
    [input],
  );

  if (Contents) {
    return (
      <Contents
        actorId={actorId}
        input={readyInput}
        initialValue={value}
        onNavigate={onNavigate}
        onHelp={onHelp}
      />
    );
  }

  const failed = failedAttempt === attempt;
  return (
    <>
      <input
        ref={input}
        type="search"
        className={styles.input}
        dir="auto"
        aria-label={t("input")}
        value={value}
        maxLength={maxSearchQueryLength}
        placeholder={t("placeholder")}
        onChange={(event) => setValue(event.target.value)}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          setValue(event.currentTarget.value);
          showContents();
        }}
      />
      <p role="status" className={styles.status}>
        {t(!online ? "offline" : failed ? "unavailable" : "loading")}
      </p>
      {!online && (
        <Button variant="ghost" onClick={() => onNavigate("/review")}>
          {t("goToReview")}
        </Button>
      )}
      {online && failed && (
        <Button variant="secondary" onClick={() => retry((value) => value + 1)}>
          {t("retry")}
        </Button>
      )}
      <footer className={styles.footer}>
        <Button variant="ghost" onClick={onHelp}>
          {t("shortcuts")}
        </Button>
      </footer>
    </>
  );
}

const shortcuts = [
  ["searchAction", "Ctrl / ⌘ + K"],
  ["captureAction", "N  ·  /"],
  ["myDayAction", "G → D"],
  ["inboxAction", "G → I"],
  ["teamAction", "G → T"],
  ["projectsAction", "G → P"],
  ["nextTask", "J / K"],
  ["openTask", "Enter"],
  ["startTask", "S"],
  ["blockTask", "B"],
  ["reviewTask", "R"],
  ["completeTask", "D"],
  ["dueDate", "Shift + D"],
  ["closeAction", "Esc"],
  ["helpAction", "?"],
] as const;

function ShortcutContents({
  focus,
}: {
  focus: RefObject<HTMLDivElement | null>;
}) {
  const t = useTranslations("Search");
  const { enabled, setEnabled } = useShortcutPreference();
  return (
    <div ref={focus} tabIndex={-1} className={styles.shortcuts}>
      <Switch
        label={t("characterShortcuts")}
        checked={enabled}
        onCheckedChange={setEnabled}
      />
      <dl>
        {shortcuts.map(([action, keys]) => (
          <div key={action}>
            <dt>{t(action)}</dt>
            <dd>
              <kbd dir="ltr">{keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function WorkspaceSearch({ actorId }: { actorId: string }) {
  const shell = useTranslations("Shell");
  const t = useTranslations("Search");
  const router = useRouter();
  const pathname = usePathname();
  const { open: openCapture } = useCaptureControls();
  const { enabled } = useShortcutPreference();
  const [panel, setPanel] = useState<"search" | "help" | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const help = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);

  useEffect(() => remember(actorId, pathname), [actorId, pathname]);

  useEffect(() => {
    let pending: { time: number; target: EventTarget | null } | null = null;
    function keyboard(event: KeyboardEvent) {
      if (event.repeat) return;
      const previous = pending;
      pending = null;
      if (
        ignoreShortcut(event) ||
        document.querySelector('[role="dialog"], [role="menu"]')
      )
        return;
      const modifier = event.ctrlKey !== event.metaKey;
      if (
        modifier &&
        !event.altKey &&
        !event.shiftKey &&
        event.code === "KeyK"
      ) {
        event.preventDefault();
        setPanel("search");
        return;
      }
      if (!enabled || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "?" || (event.code === "Slash" && event.shiftKey)) {
        event.preventDefault();
        setPanel("help");
        return;
      }
      if (event.shiftKey) return;
      const destination = navigationShortcuts.get(event.code);
      if (
        previous &&
        event.target === previous.target &&
        event.timeStamp - previous.time <= 900 &&
        destination
      ) {
        event.preventDefault();
        router.push(destination);
      } else if (event.code === "KeyG") {
        pending = { time: event.timeStamp, target: event.target };
      } else if (
        (event.code === "KeyN" || event.code === "Slash") &&
        window.matchMedia("(min-width: 640px)").matches
      ) {
        event.preventDefault();
        openCapture();
      }
    }
    // Consume navigation chords before a focused task handles the same letter.
    window.addEventListener("keydown", keyboard, true);
    return () => window.removeEventListener("keydown", keyboard, true);
  }, [enabled, openCapture, router]);

  useEffect(() => {
    if (panel === "help") help.current?.focus({ preventScroll: true });
  }, [panel]);

  function navigate(href: string) {
    leaving.current = true;
    setPanel(null);
    router.push(href);
  }

  return (
    <Sheet
      open={panel !== null}
      onOpenChange={(open) => setPanel(open ? "search" : null)}
      title={t(panel === "help" ? "shortcuts" : "title")}
      description={t(panel === "help" ? "shortcutDescription" : "description")}
      closeLabel={shell("close")}
      initialFocusRef={panel === "help" ? help : input}
      onCloseAutoFocus={(event) => {
        if (leaving.current) {
          leaving.current = false;
          event.preventDefault();
        }
      }}
      trigger={
        <Button
          variant="ghost"
          aria-label={shell("search")}
          title={shell("search")}
          aria-keyshortcuts="Control+K Meta+K"
        >
          <Search size={20} strokeWidth={1.75} aria-hidden="true" />
        </Button>
      }
    >
      {panel === "help" ? (
        <ShortcutContents focus={help} />
      ) : panel === "search" ? (
        <SearchPanel
          key={actorId}
          actorId={actorId}
          input={input}
          onNavigate={navigate}
          onHelp={() => setPanel("help")}
        />
      ) : null}
    </Sheet>
  );
}
