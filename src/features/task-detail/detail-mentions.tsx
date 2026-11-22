"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { Textarea } from "../../components/ui/controls";
import { normalizeForMatch } from "../../lib/capture/normalize";
import styles from "./detail-content.module.css";

type MentionPerson = Readonly<{
  id: string;
  nameEn: string;
  nameAr: string | null;
  active: boolean;
}>;
type MentionAnchor = Readonly<{
  userId: string;
  start: number;
  end: number;
  label: string;
}>;
export type MentionDraft = Readonly<{
  text: string;
  mentions: readonly MentionAnchor[];
}>;
export const emptyMentionDraft: MentionDraft = { text: "", mentions: [] };

export function mentionIds(draft: MentionDraft) {
  return [
    ...new Set(
      draft.mentions.flatMap(({ userId, start, end, label }) =>
        draft.text.slice(start, end) === label ? [userId] : [],
      ),
    ),
  ];
}

/** Preserve chosen identities through surrounding edits, and drop edited labels. */
function editDraft(draft: MentionDraft, text: string): MentionDraft {
  if (text === draft.text) return draft;
  if (draft.mentions.length === 0) return { text, mentions: [] };
  let start = 0;
  while (start < text.length && text[start] === draft.text[start]) start++;
  let oldEnd = draft.text.length;
  let newEnd = text.length;
  while (
    oldEnd > start &&
    newEnd > start &&
    draft.text[oldEnd - 1] === text[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }
  const delta = newEnd - oldEnd;
  const mentions = draft.mentions.flatMap((anchor) => {
    if (anchor.end <= start) return [anchor];
    if (anchor.start < oldEnd) return [];
    return [
      { ...anchor, start: anchor.start + delta, end: anchor.end + delta },
    ];
  });
  return { text, mentions };
}

function findMention(text: string, cursor: number) {
  const prefix = /(?:^|[\s(])@([\p{L}\p{M}\p{N}_.’'\-]*)$/u.exec(
    text.slice(0, cursor),
  );
  if (!prefix) return;
  const tail = /^[\p{L}\p{M}\p{N}_.’'\-]*/u.exec(text.slice(cursor));
  return {
    start: cursor - prefix[1].length - 1,
    end: cursor + (tail?.[0].length ?? 0),
    term: prefix[1],
  };
}

export function MentionTextarea({
  id,
  draft,
  onChange,
  people,
  inputRef,
  disabled,
  rows = 3,
  required,
}: {
  id: string;
  draft: MentionDraft;
  onChange(draft: MentionDraft): void;
  people: readonly MentionPerson[];
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  disabled?: boolean;
  rows?: number;
  required?: boolean;
}) {
  const t = useTranslations("TaskDetail.mentions");
  const locale = useLocale();
  const listId = useId();
  const localRef = useRef<HTMLTextAreaElement>(null);
  const field = inputRef ?? localRef;
  const pendingCaret = useRef<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const [option, setOption] = useState({ key: "", index: -1 });

  useLayoutEffect(() => {
    if (!field.current || pendingCaret.current === null) return;
    const position = pendingCaret.current;
    pendingCaret.current = null;
    field.current.focus({ preventScroll: true });
    field.current.setSelectionRange(position, position);
  }, [draft, field]);

  const query =
    focused && !composing && !disabled && findMention(draft.text, cursor);
  const key = query ? `${query.start}:${query.term}` : "";
  const term = query ? normalizeForMatch(query.term) : "";
  const suggestions =
    query &&
    key !== dismissed &&
    !draft.mentions.some(
      ({ start, end }) => start <= query.start && query.end <= end,
    )
      ? people.filter(
          ({ active, nameEn, nameAr }) =>
            active &&
            [nameEn, nameAr].some(
              (name) => name && normalizeForMatch(name).includes(term),
            ),
        )
      : [];
  const active =
    option.key === key ? Math.min(option.index, suggestions.length - 1) : -1;
  const optionId = (index: number) => `${listId}-${index}`;
  const activeId = active >= 0 ? optionId(active) : undefined;
  const displayName = (person: MentionPerson) =>
    locale === "ar" ? person.nameAr || person.nameEn : person.nameEn;

  useEffect(() => {
    if (activeId)
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function choose(person: MentionPerson) {
    if (!query) return;
    const label = `@${displayName(person)}`;
    const end = query.start + label.length;
    const after = draft.text.slice(query.end);
    const space = /^\s/u.test(after) ? "" : " ";
    const next = editDraft(
      draft,
      draft.text.slice(0, query.start) + label + space + after,
    );
    const position = end + space.length;
    pendingCaret.current = position;
    setCursor(position);
    setDismissed(key);
    onChange({
      ...next,
      mentions: [
        ...next.mentions,
        { userId: person.id, start: query.start, end, label },
      ],
    });
  }

  function keydown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!suggestions.length || composing || event.nativeEvent.isComposing)
      return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next =
        active === -1 && step === -1 ? suggestions.length - 1 : active + step;
      setOption({
        key,
        index: (next + suggestions.length) % suggestions.length,
      });
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      choose(suggestions[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(key);
    }
  }

  return (
    <div className={styles.mentionEditor}>
      <Textarea
        id={id}
        ref={field}
        rows={rows}
        required={required}
        disabled={disabled}
        value={draft.text}
        aria-autocomplete={people.length ? "list" : undefined}
        aria-controls={suggestions.length ? listId : undefined}
        aria-activedescendant={activeId}
        onFocus={(event) => {
          setFocused(true);
          setCursor(event.currentTarget.selectionStart);
        }}
        onBlur={() => setFocused(false)}
        onSelect={(event) => setCursor(event.currentTarget.selectionStart)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onChange={(event) => {
          const { value, selectionStart } = event.currentTarget;
          setCursor(selectionStart);
          setDismissed("");
          onChange(editDraft(draft, value));
        }}
        onKeyDown={keydown}
      />
      {suggestions.length > 0 && (
        <ul
          className={styles.mentionOptions}
          id={listId}
          role="listbox"
          aria-label={t("suggestions")}
        >
          {suggestions.map((person, index) => (
            <li
              className={styles.mentionOption}
              id={optionId(index)}
              key={person.id}
              role="option"
              aria-selected={index === active}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(person)}
            >
              <bdi dir="auto">{displayName(person)}</bdi>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
