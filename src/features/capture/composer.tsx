"use client";

import {
  CalendarDays,
  Clock3,
  Ellipsis,
  Flag,
  Folder,
  Plus,
  Square,
  UserRound,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { Avatar, Skeleton } from "../../components/ui/content";
import {
  Button,
  Checkbox,
  Chip,
  Field,
  Input,
  Textarea,
  fieldDescriptionId,
} from "../../components/ui/basic-controls";
import controlStyles from "../../components/ui/controls.module.css";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet } from "../../components/ui/overlays";
import type { SelectOption } from "../../components/ui/select";
import type {
  CaptureDraftKind,
  CaptureReferenceKind,
} from "../../lib/capture/draft";
import { normalizeForMatch } from "../../lib/capture/normalize";
import { captureChecklistSteps } from "../../lib/capture/submission";
import { phoneCaptureTriggerId } from "./phone-startup";
import {
  useCapture,
  useCaptureControls,
  useCaptureHasDraft,
  useCaptureSheetOpen,
} from "./provider";
import type { CaptureController } from "./types";
import styles from "./composer.module.css";

type Surface = "desktop" | "phone" | "plan";
const media = "(min-width: 40rem)";
function subscribeDesktop(changed: () => void) {
  const query = window.matchMedia(media);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}
const desktopSnapshot = () => window.matchMedia(media).matches;
const serverDesktop = () => false;
function useDesktop() {
  return useSyncExternalStore(subscribeDesktop, desktopSnapshot, serverDesktop);
}
function useDelayedLoading(loading: boolean) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setVisible(true), 150);
    return () => window.clearTimeout(timer);
  }, [loading]);
  if (!loading && visible) setVisible(false);
  return loading && visible;
}

interface Suggestion {
  id: string;
  name: string;
  workloadCount?: number | null;
}

function CaptureChoice({
  id,
  value,
  disabled,
  placeholder,
  options,
  onValueChange,
}: {
  id: string;
  value: string;
  disabled?: boolean;
  placeholder: string;
  options: readonly SelectOption[];
  onValueChange(value: string): void;
}) {
  return (
    <select
      id={id}
      className={controlStyles.input}
      value={options.some((option) => option.value === value) ? value : ""}
      disabled={disabled || options.length === 0}
      onChange={(event) => onValueChange(event.currentTarget.value)}
    >
      <option value="" disabled>
        {placeholder}
      </option>
      {options.map((option) => (
        <option
          key={option.value}
          value={option.value}
          dir="auto"
          disabled={option.disabled}
        >
          {option.label}
        </option>
      ))}
    </select>
  );
}
function Composer({
  surface,
  inputRef,
  active,
}: {
  surface: Surface;
  inputRef: RefObject<HTMLInputElement | null>;
  active: boolean;
}) {
  const capture = useCapture();
  const hasDraft = useCaptureHasDraft();
  const t = useTranslations("Capture");
  const locale = useLocale();
  const form = useRef<HTMLFormElement>(null);
  const composing = useRef(false);
  const wasActive = useRef(false);
  const [focused, setFocused] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [option, setOption] = useState({ key: "", index: -1 });
  const [example, setExample] = useState(0);
  const hasInput = Boolean(capture.draft.input.trim());
  const delayedLoading = useDelayedLoading(capture.loading && !capture.lookup);
  const inputId = `capture-input-${surface}`;
  const listId = `capture-suggestions-${surface}`;
  const problemId = `capture-problem-${surface}`;
  const name = (person: { nameEn: string; nameAr?: string | null }) =>
    locale === "ar" ? person.nameAr || person.nameEn : person.nameEn;
  useEffect(() => {
    const justOpened = active && !wasActive.current;
    wasActive.current = active;
    if (
      active &&
      ((surface !== "desktop" && justOpened) ||
        form.current?.contains(document.activeElement))
    )
      inputRef.current?.focus({ preventScroll: true });
  }, [active, capture.focusVersion, inputRef, surface]);
  useEffect(() => {
    if (
      focused ||
      hasInput ||
      !active ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const timer = window.setInterval(
      () => setExample((value) => (value + 1) % 2),
      8_000,
    );
    return () => window.clearInterval(timer);
  }, [focused, hasInput, active]);

  const query = focused
    ? /(?:^|\s)([@#])([\p{L}\p{M}\p{N}_'’\-]*)$/u.exec(
        capture.draft.input.slice(0, cursor),
      )
    : null;
  const kind: CaptureReferenceKind | null = query
    ? query[1] === "@"
      ? "person"
      : "project"
    : null;
  const queryText = query
    ? normalizeForMatch(query[2].replaceAll("_", " "))
    : "";
  const suggestions: Suggestion[] =
    kind === "person"
      ? (capture.lookup?.users ?? [])
          .filter((person) =>
            [person.nameEn, person.nameAr].some(
              (value) =>
                value && normalizeForMatch(value).startsWith(queryText),
            ),
          )
          .map((person) => ({
            id: person.id,
            name: name(person),
            workloadCount: person.workloadCount,
          }))
      : kind === "project"
        ? (capture.lookup?.projects ?? [])
            .filter((project) =>
              normalizeForMatch(project.name).startsWith(queryText),
            )
            .map((project) => ({ id: project.id, name: project.name }))
        : [];
  const queryKey = kind
    ? `${kind}:${query?.index}:${queryText}:${suggestions.map((item) => item.id).join(",")}`
    : "";
  const showSuggestions = Boolean(
    kind && capture.lookup && dismissed !== queryKey,
  );
  const activeIndex =
    option.key === queryKey
      ? Math.min(option.index, suggestions.length - 1)
      : -1;
  const activeOptionId =
    showSuggestions && activeIndex >= 0
      ? `capture-option-${surface}-${kind}-${suggestions[activeIndex].id}`
      : undefined;
  useEffect(() => {
    if (activeOptionId)
      document
        .getElementById(activeOptionId)
        ?.scrollIntoView({ block: "nearest" });
  }, [activeOptionId]);
  const resolutionKinds = new Set<CaptureReferenceKind>(
    capture.derived?.selectionIssues.map((issue) => issue.kind),
  );
  for (const token of capture.derived?.tokens ?? [])
    if (
      (token.kind === "person" || token.kind === "project") &&
      token.status !== "resolved"
    )
      resolutionKinds.add(token.kind);
  const unresolved = resolutionKinds.size > 0;
  const canClearProject =
    capture.reviewingOffline && resolutionKinds.has("project");
  const showQueuedStatus = surface !== "desktop" && capture.queuedCount > 0;
  const showProblem = Boolean(
    capture.problem &&
    capture.problem !== "saveFailed" &&
    (!unresolved || capture.problem !== "unresolved"),
  );
  const personSuggestions = kind === "person";
  const projectSuggestions = kind === "project";

  function refocus() {
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      // Keep a selection made after choosing a suggestion or removing a chip.
      if (
        document.activeElement === input &&
        input.selectionStart !== input.selectionEnd
      )
        return;
      input.focus({ preventScroll: true });
      const end = input.value.length;
      input.setSelectionRange(end, end);
      setCursor(end);
    });
  }
  function choose(
    referenceKind: CaptureReferenceKind,
    id: string,
    appendSpace: boolean,
  ) {
    capture.chooseReference(referenceKind, id, appendSpace);
    setDismissed(queryKey);
    refocus();
  }
  function keydown(event: KeyboardEvent<HTMLInputElement>) {
    if (
      composing.current ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    ) {
      if (event.key === "Enter") event.preventDefault();
      return;
    }
    if (
      showSuggestions &&
      (event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      event.preventDefault();
      if (suggestions.length)
        setOption({
          key: queryKey,
          index:
            activeIndex < 0
              ? event.key === "ArrowDown"
                ? 0
                : suggestions.length - 1
              : (activeIndex +
                  (event.key === "ArrowDown" ? 1 : -1) +
                  suggestions.length) %
                suggestions.length,
        });
    } else if (showSuggestions && event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      if (kind && suggestions[activeIndex])
        choose(kind, suggestions[activeIndex].id, true);
    } else if (showSuggestions && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDismissed(queryKey);
    }
  }
  function literal(kind: CaptureDraftKind) {
    capture.makeLiteral(kind);
    refocus();
  }
  const derived = capture.derived;
  const manualDate = capture.draft.dueDateOverride;
  const inferredDate = derived?.tokens.find((entry) => entry.kind === "date");
  const clearDateLabel = manualDate
    ? t("clearDueDate")
    : inferredDate
      ? t("treatAsTitle", { text: inferredDate.text })
      : undefined;
  const chips: {
    kind: CaptureDraftKind;
    label: string;
    source?: string;
    icon: typeof UserRound;
    removable: boolean;
  }[] = [];
  if (derived && hasInput) {
    const owner = capture.lookup?.users.find(
      (person) => person.id === derived.ownerId,
    );
    const personTokens = derived.tokens.filter(
      (token) => token.kind === "person" && token.status === "resolved",
    );
    if (!resolutionKinds.has("person") && owner)
      chips.push({
        kind: "person",
        label: owner.id === capture.actorId ? t("me") : name(owner),
        source: personTokens.map((token) => token.text).join(" "),
        icon: UserRound,
        removable:
          personTokens.length > 0 || Boolean(capture.draft.choices.person),
      });
    const project = capture.lookup?.projects.find(
      (item) => item.id === derived.projectId,
    );
    if (project && !resolutionKinds.has("project"))
      chips.push({
        kind: "project",
        label: project.name,
        source: derived.tokens
          .filter((token) => token.kind === "project")
          .map((token) => token.text)
          .join(" "),
        icon: Folder,
        removable: true,
      });
    if (derived.dueTime)
      chips.push({
        kind: "time",
        label: derived.dueTime,
        source: derived.tokens.find((token) => token.kind === "time")?.text,
        icon: Clock3,
        removable: true,
      });
    if (derived.tokens.some((token) => token.kind === "priority"))
      chips.push({
        kind: "priority",
        label: t(derived.priority === "URGENT" ? "urgent" : "high"),
        source: derived.tokens
          .filter((token) => token.kind === "priority")
          .map((token) => token.text)
          .join(" "),
        icon: Flag,
        removable: true,
      });
  }
  return (
    <form
      ref={form}
      id={`capture-form-${surface}`}
      className={styles.composer}
      aria-label={t("title")}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!capture.saving && !composing.current) {
          inputRef.current?.focus({ preventScroll: true });
          void capture.submit();
        }
      }}
    >
      <div className={styles.inputRow}>
        <div className={styles.inputArea}>
          <Field id={inputId} label={t("inputLabel")}>
            <Input
              id={inputId}
              ref={inputRef}
              value={capture.draft.input}
              role="combobox"
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-expanded={showSuggestions}
              aria-controls={showSuggestions ? listId : undefined}
              aria-activedescendant={activeOptionId}
              aria-invalid={
                capture.problem === "emptyTitle" ||
                capture.problem === "unresolved" ||
                undefined
              }
              aria-describedby={`${inputId}-help${capture.problem && capture.problem !== "saveFailed" ? ` ${problemId}` : ""}`}
              placeholder={t(example ? "exampleFollowup" : "exampleAgenda")}
              autoComplete="off"
              enterKeyHint="done"
              onChange={(event) => {
                setCursor(
                  event.target.selectionStart ?? event.target.value.length,
                );
                setDismissed(null);
                capture.editInput(event.target.value);
              }}
              onSelect={(event) =>
                setCursor(
                  event.currentTarget.selectionStart ??
                    event.currentTarget.value.length,
                )
              }
              onFocus={(event) => {
                setFocused(true);
                setCursor(
                  event.currentTarget.selectionStart ??
                    event.currentTarget.value.length,
                );
              }}
              onBlur={() => setFocused(false)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onKeyDown={keydown}
            />
          </Field>
          {showSuggestions && (
            <ul
              id={listId}
              className={styles.suggestions}
              role="listbox"
              aria-label={t(
                kind === "person" ? "peopleSuggestions" : "projectSuggestions",
              )}
            >
              {suggestions.map((item, index) => (
                <li
                  id={`capture-option-${surface}-${kind}-${item.id}`}
                  key={item.id}
                  role="option"
                  aria-selected={index === activeIndex}
                  className={styles.option}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => setOption({ key: queryKey, index })}
                  onClick={() => {
                    if (kind) choose(kind, item.id, true);
                  }}
                >
                  {personSuggestions && (
                    <span aria-hidden="true">
                      <Avatar name={item.name} userId={item.id} />
                    </span>
                  )}
                  {projectSuggestions && (
                    <Folder size={18} aria-hidden="true" />
                  )}
                  <span className={styles.optionText}>
                    <bdi>{item.name}</bdi>
                    {item.workloadCount !== undefined &&
                      item.workloadCount !== null && (
                        <span className={styles.workload}>
                          {t("workload", { count: item.workloadCount })}
                        </span>
                      )}
                  </span>
                </li>
              ))}
              {suggestions.length === 0 && (
                <li
                  className={styles.noMatches}
                  role="option"
                  aria-disabled="true"
                  aria-selected="false"
                >
                  {t(kind === "person" ? "noPeople" : "noProjects")}
                </li>
              )}
            </ul>
          )}
        </div>
        <Button
          id={`capture-add-${surface}`}
          type="submit"
          variant={
            hasInput ? (surface === "plan" ? "secondary" : "primary") : "ghost"
          }
          loading={capture.saving}
          disabled={!capture.context}
        >
          {t("add")}
        </Button>
      </div>
      <p id={`${inputId}-help`} className={styles.helper}>
        {t("helper")}
      </p>
      {delayedLoading && (
        <p className={styles.status} role="status">
          {t("contextLoading")}
        </p>
      )}
      {capture.contextError && capture.online && (
        <div
          id={`capture-context-error-${surface}`}
          className={styles.contextError}
          role="alert"
        >
          <p>{t("contextFailed")}</p>
          <Button
            id={`capture-retry-context-${surface}`}
            variant="ghost"
            onClick={() => {
              inputRef.current?.focus({ preventScroll: true });
              capture.retryContext();
            }}
          >
            {t("retryContext")}
          </Button>
        </div>
      )}
      {!capture.online && (
        <p className={styles.offline} role="status">
          {t(capture.context ? "offline" : "offlineContext")}
        </p>
      )}
      {showQueuedStatus && (
        <p className={styles.status} role="status">
          {t("offlineQueued", {
            count: capture.queuedCount,
            number: String(capture.queuedCount),
          })}
        </p>
      )}
      {capture.reviewingOffline && (
        <div className={styles.contextError} role="status">
          <p>{t("offlineEditing")}</p>
          <Button
            variant="ghost"
            disabled={capture.saving}
            onClick={capture.cancelOfflineReview}
          >
            {t("offlineCancelReview")}
          </Button>
        </div>
      )}
      {capture.hasOfflineReview && !capture.reviewingOffline && (
        <div className={styles.contextError} role="status">
          <p>{t("offlineReview")}</p>
          <Button
            variant="ghost"
            disabled={
              !capture.online || !capture.context || hasDraft || capture.saving
            }
            onClick={capture.reviewOffline}
          >
            {t("offlineReviewAction")}
          </Button>
        </div>
      )}
      <div
        id={`capture-chips-${surface}`}
        className={styles.chips}
        aria-label={t("inferred")}
      >
        <div id={`capture-chip-date-${surface}`} className={styles.dueDate}>
          <CaptureDueDate
            value={hasInput || manualDate ? derived?.dueDate : undefined}
            today={capture.context?.today}
            holidays={capture.lookup?.holidays}
            onValueChange={capture.setDueDate}
          />
          {clearDateLabel && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={clearDateLabel}
              onClick={() => {
                if (manualDate) {
                  capture.setDueDate();
                  refocus();
                } else literal("date");
              }}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          )}
        </div>
        {chips.map((chip) => {
          const Icon = chip.icon;
          const removeLabel = chip.source
            ? t("treatAsTitle", { text: chip.source })
            : t(chip.kind === "project" ? "removeProject" : "removeChoice", {
                name: chip.label,
              });
          return (
            <span
              key={chip.kind}
              id={`capture-chip-${chip.kind}-${surface}`}
              className={styles.chipWrap}
              data-priority={
                chip.kind === "priority" ? derived?.priority : undefined
              }
            >
              {chip.removable ? (
                <Chip
                  onRemove={() => literal(chip.kind)}
                  removeLabel={removeLabel}
                >
                  <span className={styles.chipLabel}>
                    <Icon size={14} aria-hidden="true" />
                    <bdi>{chip.label}</bdi>
                  </span>
                </Chip>
              ) : (
                <Chip>
                  <span className={styles.chipLabel}>
                    <Icon size={14} aria-hidden="true" />
                    <bdi>{chip.label}</bdi>
                  </span>
                </Chip>
              )}
            </span>
          );
        })}
      </div>
      {unresolved && capture.lookup && (
        <div
          id={capture.problem === "unresolved" ? problemId : undefined}
          className={styles.resolution}
          role={capture.problem === "unresolved" ? "alert" : "status"}
        >
          <p>{t("unresolved")}</p>
          {[...resolutionKinds].map((referenceKind) => {
            const choosingPerson = referenceKind === "person";
            const id = `capture-resolve-${referenceKind}-${surface}`;
            const label = t(choosingPerson ? "choosePerson" : "chooseProject");
            const options = choosingPerson
              ? capture.lookup!.users.map((person) => ({
                  value: person.id,
                  label: name(person),
                }))
              : capture.lookup!.projects.map((project) => ({
                  value: project.id,
                  label: project.name,
                }));
            return (
              <Field key={referenceKind} id={id} label={label}>
                <CaptureChoice
                  id={id}
                  value={capture.draft.choices[referenceKind]?.id ?? ""}
                  placeholder={
                    options.length
                      ? label
                      : t(choosingPerson ? "noPeople" : "noProjects")
                  }
                  options={options}
                  onValueChange={(value) => choose(referenceKind, value, false)}
                />
              </Field>
            );
          })}
          {canClearProject && (
            <Button variant="ghost" onClick={() => literal("project")}>
              {t("offlineNoProject")}
            </Button>
          )}
        </div>
      )}
      <CaptureDetailsFields
        surface={surface}
        actorId={capture.actorId}
        lookup={capture.lookup}
        contextError={capture.contextError}
        details={capture.details}
        patchDetails={capture.patchDetails}
      />
      {showProblem && capture.problem && (
        <div id={problemId} className={styles.problem} role="alert">
          <p>{t(capture.problem)}</p>
        </div>
      )}
      {capture.hasFailedSave && (
        <div
          id={`capture-failed-save-${surface}`}
          className={styles.problem}
          role="alert"
        >
          <p>{t("saveFailed")}</p>
          <Button
            id={`capture-retry-save-${surface}`}
            variant="secondary"
            disabled={capture.saving}
            onClick={() => {
              inputRef.current?.focus({ preventScroll: true });
              void capture.retryFailed();
            }}
          >
            {t("retry")}
          </Button>
          <Button
            id={`capture-discard-save-${surface}`}
            variant="ghost"
            disabled={capture.saving}
            onClick={() => {
              inputRef.current?.focus({ preventScroll: true });
              capture.discardFailed();
            }}
          >
            {t("discardFailed")}
          </Button>
        </div>
      )}
      {capture.saving && (
        <p
          id={`capture-pending-${surface}`}
          className={styles.status}
          role="status"
        >
          {t("adding")}
        </p>
      )}
    </form>
  );
}

const CaptureDueDate = memo(function CaptureDueDate({
  value,
  today,
  holidays,
  onValueChange,
}: {
  value?: string;
  today?: string;
  holidays?: readonly string[];
  onValueChange(date: string): void;
}) {
  const ui = useTranslations("Ui.date");
  const locale = useLocale() === "ar" ? "ar" : "en";
  return today ? (
    <DatePicker
      compact
      label={ui("label")}
      locale={locale}
      value={value}
      today={today}
      holidays={holidays}
      onValueChange={onValueChange}
      labels={{
        today: ui("today"),
        tomorrow: ui("tomorrow"),
        thursday: ui("thursday"),
        nextWeek: ui("nextWeek"),
        pick: ui("pick"),
        nonWorking: ui("nonWorking"),
        holiday: ui("holiday"),
        previousMonth: ui("previousMonth"),
        nextMonth: ui("nextMonth"),
      }}
    />
  ) : (
    <Button disabled>
      <CalendarDays size={20} strokeWidth={1.75} aria-hidden="true" />
      {ui("label")}
    </Button>
  );
});

const CaptureDetailsFields = memo(function CaptureDetailsFields({
  surface,
  actorId,
  lookup,
  contextError,
  details,
  patchDetails,
}: Pick<
  CaptureController,
  "actorId" | "lookup" | "contextError" | "details" | "patchDetails"
> & {
  surface: Surface;
}) {
  const t = useTranslations("Capture");
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const checklistInput = useRef<HTMLInputElement>(null);
  const composingStep = useRef(false);
  const checklistId = `capture-checklist-${surface}`;
  const steps = captureChecklistSteps(details.checklistText);
  const stepDraft = details.checklistDraftText ?? "";
  const newStep = stepDraft.trim();

  function addStep() {
    if (!newStep || composingStep.current) return;
    patchDetails({
      checklistText: [...steps, newStep].join("\n"),
      checklistDraftText: "",
    });
    checklistInput.current?.focus({ preventScroll: true });
  }

  function removeStep(index: number) {
    patchDetails({
      checklistText: steps
        .filter((_, position) => position !== index)
        .join("\n"),
    });
    checklistInput.current?.focus({ preventScroll: true });
  }

  const requester = details.requesterId ?? actorId;
  const requesterOptions: SelectOption[] = (lookup?.users ?? []).map(
    (person) => ({
      value: person.id,
      label: locale === "ar" ? person.nameAr || person.nameEn : person.nameEn,
    }),
  );
  if (lookup && !requesterOptions.some((item) => item.value === requester))
    requesterOptions.unshift({
      value: requester,
      label: t("unavailablePerson"),
      disabled: true,
    });
  return (
    <details
      id={`capture-details-${surface}`}
      className={styles.details}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>{t("details")}</summary>
      {expanded && (
        <div className={styles.detailFields}>
          <Field id={`capture-requester-${surface}`} label={t("requester")}>
            <CaptureChoice
              id={`capture-requester-${surface}`}
              value={lookup ? requester : ""}
              options={requesterOptions}
              disabled={!lookup}
              placeholder={t(contextError ? "contextFailed" : "contextLoading")}
              onValueChange={(requesterId) => patchDetails({ requesterId })}
            />
          </Field>
          <Field id={`capture-description-${surface}`} label={t("description")}>
            <Textarea
              id={`capture-description-${surface}`}
              value={details.description}
              onChange={(event) =>
                patchDetails({ description: event.target.value })
              }
            />
          </Field>
          <Field
            id={checklistId}
            label={t("checklist")}
            helper={steps.length ? undefined : t("checklistEmpty")}
          >
            {steps.length > 0 && (
              <ul
                id={`capture-checklist-items-${surface}`}
                className={styles.checklist}
                role="list"
                aria-label={t("checklist")}
              >
                {steps.map((step, index) => (
                  <li key={`${step}-${index}`} className={styles.checklistStep}>
                    <Square size={16} aria-hidden="true" />
                    <bdi>{step}</bdi>
                    <Button
                      variant="ghost"
                      size="md"
                      aria-label={t("checklistRemove", { step })}
                      onClick={() => removeStep(index)}
                    >
                      <X size={16} aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className={styles.checklistEntry}>
              <Input
                id={checklistId}
                ref={checklistInput}
                value={stepDraft}
                aria-describedby={
                  steps.length ? undefined : fieldDescriptionId(checklistId)
                }
                onChange={(event) =>
                  patchDetails({ checklistDraftText: event.target.value })
                }
                onCompositionStart={() => {
                  composingStep.current = true;
                }}
                onCompositionEnd={() => {
                  composingStep.current = false;
                }}
                onBlur={() => {
                  composingStep.current = false;
                }}
                onKeyDown={(event) => {
                  if (
                    event.key !== "Enter" ||
                    composingStep.current ||
                    event.nativeEvent.isComposing ||
                    event.keyCode === 229
                  )
                    return;
                  event.preventDefault();
                  addStep();
                }}
              />
              <Button size="md" disabled={!newStep} onClick={addStep}>
                {t("checklistAdd")}
              </Button>
            </div>
          </Field>
          <div>
            <Checkbox
              id={`capture-private-${surface}`}
              checked={details.isPrivate}
              label={t("private")}
              onCheckedChange={(checked) =>
                patchDetails({ isPrivate: checked === true })
              }
            />
            <p className={styles.helper}>{t("privateHelp")}</p>
          </div>
        </div>
      )}
    </details>
  );
});

function focusWelcomeTarget(target: HTMLElement | null) {
  if (!target) return;
  try {
    if (sessionStorage.getItem("mahamm:entry-focus") !== "1") return;
    sessionStorage.removeItem("mahamm:entry-focus");
    target.focus({ preventScroll: true });
  } catch {
    /* Entry still works without the optional focus hint. */
  }
}

export function DesktopCapture() {
  const input = useRef<HTMLInputElement>(null);
  const desktop = useDesktop();
  const t = useTranslations("Capture");
  useEffect(() => {
    if (desktop) focusWelcomeTarget(input.current);
  }, [desktop]);
  return (
    <div className={styles.desktop}>
      {desktop ? (
        <Composer surface="desktop" inputRef={input} active />
      ) : (
        <div className={styles.desktopPlaceholder}>
          <Skeleton kind="row" label={t("title")} />
        </div>
      )}
    </div>
  );
}

export function InlinePlanCapture() {
  const input = useRef<HTMLInputElement>(null);
  return <Composer surface="plan" inputRef={input} active />;
}

export function PhoneCapture() {
  const capture = useCaptureControls();
  const sheetOpen = useCaptureSheetOpen();
  const t = useTranslations("Capture");
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const desktop = useDesktop();
  const openCapture = capture.open;
  useLayoutEffect(() => {
    const button = trigger.current;
    const pressed = window.mahammTakePhoneCapture?.(button);
    if (desktopSnapshot()) return;
    focusWelcomeTarget(button);
    if (pressed) {
      button?.focus({ preventScroll: true });
      openCapture();
    }
  }, [openCapture]);
  return (
    <div className={styles.phone}>
      <Sheet
        open={sheetOpen && !desktop}
        onOpenChange={(open) => (open ? capture.open() : capture.close())}
        title={t("title")}
        description={t("sheetDescription")}
        closeLabel={t("close")}
        initialFocusRef={input}
        trigger={
          <button
            id={phoneCaptureTriggerId}
            ref={trigger}
            type="button"
            className={styles.phoneButton}
            aria-label={t("title")}
            title={t("title")}
            suppressHydrationWarning
          >
            <Plus
              className={styles.phonePlus}
              size={26}
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <Ellipsis
              className={styles.phonePending}
              size={26}
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </button>
        }
      >
        <Composer
          surface="phone"
          inputRef={input}
          active={sheetOpen && !desktop}
        />
      </Sheet>
      <span className={styles.phoneLabel} aria-hidden="true">
        {t("add")}
      </span>
    </div>
  );
}
