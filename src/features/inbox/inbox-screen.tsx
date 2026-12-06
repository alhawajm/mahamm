"use client";

import {
  Ban,
  CalendarDays,
  CircleCheck,
  CircleX,
  Clock3,
  Crown,
  Ellipsis,
  Folder,
  Link2,
} from "lucide-react";
import * as DropdownMenu from "radix-ui/dropdown-menu";
import * as Tabs from "radix-ui/tabs";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Avatar,
  Card,
  EmptyState,
  Skeleton,
} from "../../components/ui/content";
import {
  Button,
  Chip,
  Combobox,
  Field,
  RadioGroup,
  Textarea,
} from "../../components/ui/controls";
import { DatePicker } from "../../components/ui/date-picker";
import { Sheet, useToast } from "../../components/ui/overlays";
import {
  inboxActionSchema,
  readInboxLocation,
  type InboxAction,
  type InboxCard,
  type InboxDto,
} from "../../lib/inbox";
import {
  BUSINESS_TZ,
  calendarDateToStorage,
  deadlineInstant,
} from "../../lib/time";
import { useInbox, useInboxAction } from "./data";
import styles from "./inbox-screen.module.css";

type Command = InboxAction["action"];
type OpenAction = (
  command: Command,
  card: InboxCard,
  opener: HTMLElement,
) => void;
type Selection = { command: Command; card: InboxCard; opener: HTMLElement };

const declineReasons = [
  "NOT_MINE",
  "NO_CAPACITY",
  "NEED_INFO",
  "OTHER",
] as const;
const outcomeIcons = {
  PENDING: Clock3,
  ACCEPTED: CircleCheck,
  DECLINED: CircleX,
  MERGED: Link2,
  CANCELLED: Ban,
};

function subscribeOnline(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}
const browserOnline = () => navigator.onLine;
const serverOnline = () => true;

function personName(person: InboxCard["owner"], locale: string) {
  return locale === "ar" ? person.nameAr || person.nameEn : person.nameEn;
}

function dateLabel(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: "UTC",
    dateStyle: "medium",
  }).format(calendarDateToStorage(value));
}

function timeLabel(value: string, time: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    numberingSystem: "latn",
    timeZone: BUSINESS_TZ,
    timeStyle: "short",
  }).format(deadlineInstant(value, time));
}

function relativeLabel(value: string, now: string, locale: string) {
  const minutes = Math.max(
    0,
    Math.floor((Date.parse(now) - Date.parse(value)) / 60_000),
  );
  const format = new Intl.RelativeTimeFormat(`${locale}-u-nu-latn`, {
    numeric: "auto",
  });
  if (minutes < 60) return format.format(-minutes, "minute");
  if (minutes < 1440) return format.format(-Math.floor(minutes / 60), "hour");
  return format.format(-Math.floor(minutes / 1440), "day");
}

function MoreActions({
  card,
  commands,
  online,
  onOpen,
}: {
  card: InboxCard;
  commands: readonly Command[];
  online: boolean;
  onOpen: OpenAction;
}) {
  const t = useTranslations("Inbox");
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          className={styles.more}
          aria-label={t("more")}
          disabled={!online}
        >
          <Ellipsis size={20} aria-hidden="true" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={styles.menu}
          align="end"
          sideOffset={4}
        >
          {commands.map((command) => (
            <DropdownMenu.Item
              key={command}
              className={styles.menuItem}
              onSelect={() => {
                // Open the sheet after the menu has restored focus.
                requestAnimationFrame(() => {
                  if (trigger.current) onOpen(command, card, trigger.current);
                });
              }}
            >
              {command === "DROP" && card.outcome === "PENDING"
                ? t("cancelRequest")
                : t(`action.${command}`)}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function RequestCard({
  card,
  received,
  now,
  online,
  onOpen,
  titleRef,
}: {
  card: InboxCard;
  received: boolean;
  now: string;
  online: boolean;
  onOpen: OpenAction;
  titleRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  const titleId = useId();
  const participant = received ? card.requester : card.owner;
  const person = personName(participant, locale);
  const OutcomeIcon = outcomeIcons[card.outcome];
  const { dueDate, dueTime } = card;
  const declined = card.outcome === "DECLINED";
  const merged = card.outcome === "MERGED";
  const cancelled = card.outcome === "CANCELLED";
  const commands: Command[] = [];
  if (received) commands.push("MERGE", "ASK");
  if (!received && card.canRecover) commands.push("REASSIGN", "TAKE");
  if (!received && card.canCancel) commands.push("DROP");

  const button = (command: Command, variant: "primary" | "ghost") => (
    <Button
      variant={variant}
      size="md"
      disabled={!online}
      onClick={(event) => onOpen(command, card, event.currentTarget)}
    >
      {t(`action.${command}`)}
    </Button>
  );

  return (
    <article aria-labelledby={titleId}>
      <Card className={styles.card}>
        <div className={styles.cardBody}>
          <div className={styles.identity}>
            <Avatar name={person} userId={participant.id} />
            <span className={styles.person}>
              {received ? (
                <bdi>{person}</bdi>
              ) : (
                t.rich("sentTo", { person: () => <bdi>{person}</bdi> })
              )}
            </span>
            <time dateTime={card.createdAt}>
              {relativeLabel(card.createdAt, now, locale)}
            </time>
            {received && card.fromChairman && (
              <span className={styles.chairman}>
                <Crown size={14} aria-hidden="true" />
                {t("fromChairman")}
              </span>
            )}
          </div>
          <h2
            id={titleId}
            dir="auto"
            className={styles.cardTitle}
            ref={titleRef}
            tabIndex={titleRef ? -1 : undefined}
          >
            {card.title}
          </h2>
          <div className={styles.meta}>
            {card.project && (
              <Chip>
                <span className={styles.project}>
                  <Folder size={14} aria-hidden="true" />
                  <bdi>{card.project.name}</bdi>
                </span>
              </Chip>
            )}
            {dueDate && (
              <span className={styles.date}>
                <CalendarDays size={15} aria-hidden="true" />
                {t.rich(card.outcome === "ACCEPTED" ? "due" : "suggested", {
                  date: () => (
                    <time
                      dateTime={dueTime ? `${dueDate}T${dueTime}` : dueDate}
                    >
                      {dateLabel(dueDate, locale)}
                      {dueTime && (
                        <>
                          {" · "}
                          <bdi>{timeLabel(dueDate, dueTime, locale)}</bdi>
                        </>
                      )}
                    </time>
                  ),
                })}
              </span>
            )}
            {!received && (
              <span className={styles.outcome} data-outcome={card.outcome}>
                <OutcomeIcon size={15} aria-hidden="true" />
                {t(`outcome.${card.outcome}`)}
              </span>
            )}
          </div>
          {card.declineReason && declined && (
            <div className={styles.outcomeDetail}>
              <p>{t(`reasons.${card.declineReason}`)}</p>
              {card.declineNote && <p dir="auto">{card.declineNote}</p>}
            </div>
          )}
          {card.mergedInto && merged && (
            <p className={styles.outcomeDetail}>
              {t.rich("mergedInto", {
                task: () => <bdi>{card.mergedInto}</bdi>,
              })}
            </p>
          )}
          {card.dropReason && cancelled && (
            <p dir="auto" className={styles.outcomeDetail}>
              {card.dropReason}
            </p>
          )}
        </div>
        {(received || card.canReply || commands.length > 0) && (
          <div className={styles.actions}>
            {received && (
              <>
                {button("ACCEPT", "primary")}
                {button("DECLINE", "ghost")}
              </>
            )}
            {!received && card.canReply && button("REPLY", "primary")}
            {commands.length > 0 && (
              <MoreActions
                card={card}
                commands={commands}
                online={online}
                onOpen={onOpen}
              />
            )}
          </div>
        )}
        {card.comments.length > 0 && (
          <ol className={styles.thread} aria-label={t("discussion")}>
            {card.comments.map(({ id, author, body, createdAt }) => (
              <li key={id}>
                <bdi className={styles.threadAuthor}>
                  {personName(author, locale)}
                </bdi>
                <time dateTime={createdAt}>
                  {relativeLabel(createdAt, now, locale)}
                </time>
                <p dir="auto">{body}</p>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </article>
  );
}

function ActionSheet({
  selection,
  data,
  online,
  onDismiss,
  onSubmit,
  pending,
}: {
  selection: Selection;
  data: InboxDto;
  online: boolean;
  onDismiss: () => void;
  onSubmit: (id: string, input: InboxAction) => Promise<unknown>;
  pending: boolean;
}) {
  const { card, command } = selection;
  const t = useTranslations("Inbox");
  const calendar = useTranslations("Ui.date");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const toast = useToast();
  const fieldId = useId();
  const textFocus = useRef<HTMLTextAreaElement>(null);
  const submitting = useRef(false);
  const [dueDate, setDueDate] = useState(card.dueDate ?? data.defaultDueDate);
  const [reason, setReason] = useState("");
  const [target, setTarget] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState(false);
  const message = text.trim();
  const dueTime = card.dueTime;
  const locked = pending || !online;
  const cancelling = command === "DROP" && card.outcome === "PENDING";
  const textField = (label: string, required = true) => (
    <Field id={fieldId} label={label}>
      <Textarea
        id={fieldId}
        ref={textFocus}
        disabled={locked}
        value={text}
        required={required}
        onChange={(event) => {
          setText(event.target.value);
          setError(false);
        }}
      />
    </Field>
  );

  let draft: unknown;
  let content: ReactNode;
  switch (command) {
    case "ACCEPT":
    case "TAKE":
      draft = { action: command, dueDate };
      content = (
        <div className={styles.dateFields}>
          <DatePicker
            label={calendar("label")}
            locale={locale}
            today={data.today}
            holidays={data.holidays}
            value={dueDate}
            onValueChange={setDueDate}
            disabled={locked}
            labels={{
              today: calendar("today"),
              tomorrow: calendar("tomorrow"),
              thursday: calendar("thursday"),
              nextWeek: calendar("nextWeek"),
              pick: calendar("pick"),
              nonWorking: calendar("nonWorking"),
              holiday: calendar("holiday"),
              previousMonth: calendar("previousMonth"),
              nextMonth: calendar("nextMonth"),
            }}
          />
          {dueTime && (
            <p>
              {t.rich("dueTime", {
                time: () => <bdi>{timeLabel(dueDate, dueTime, locale)}</bdi>,
              })}
            </p>
          )}
        </div>
      );
      break;
    case "DECLINE":
      draft = { action: command, reason, note: message || undefined };
      content = (
        <>
          <div className={styles.reasonChoices}>
            <RadioGroup
              label={t("reason")}
              options={declineReasons.map((value) => ({
                value,
                label: t(`reasons.${value}`),
              }))}
              value={reason}
              onValueChange={setReason}
              disabled={locked}
            />
          </div>
          {reason &&
            textField(
              t(reason === "OTHER" ? "otherReason" : "declineNote"),
              reason === "OTHER",
            )}
        </>
      );
      break;
    case "MERGE":
    case "REASSIGN": {
      const merging = command === "MERGE";
      const options = merging
        ? data.mergeTargets.map((task) => ({
            value: task.id,
            label: task.title,
          }))
        : data.people
            .filter(
              (person) =>
                person.id !== card.owner.id && person.id !== card.requester.id,
            )
            .map((person) => ({
              value: person.id,
              label: personName(person, locale),
            }));
      draft = merging
        ? { action: command, targetId: target }
        : { action: command, ownerId: target };
      content = options.length ? (
        <Field
          id={fieldId}
          label={t(merging ? "mergeTarget" : "reassignOwner")}
        >
          <Combobox
            id={fieldId}
            options={options}
            value={target}
            onValueChange={setTarget}
            placeholder={t(
              merging ? "mergePlaceholder" : "reassignPlaceholder",
            )}
            searchLabel={t(merging ? "mergeSearch" : "reassignSearch")}
            emptyLabel={t(merging ? "noMergeResults" : "noReassignResults")}
            disabled={locked}
          />
        </Field>
      ) : (
        <p className={styles.noOptions}>
          {t(merging ? "noMergeResults" : "noReassignResults")}
        </p>
      );
      break;
    }
    case "ASK":
    case "REPLY":
      draft = { action: command, body: message };
      content = textField(t(command === "ASK" ? "question" : "reply"));
      break;
    case "DROP":
      draft = { action: command, reason: message };
      content = textField(t("dropReason"));
      break;
  }
  const parsed = inboxActionSchema.safeParse(draft);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || submitting.current || !parsed.success || !navigator.onLine)
      return;
    submitting.current = true;
    setError(false);
    try {
      await onSubmit(card.id, parsed.data);
      onDismiss();
      toast({ message: t(`saved.${command}`) });
    } catch {
      setError(true);
      toast({ message: t("couldNotSave"), tone: "error" });
    } finally {
      submitting.current = false;
    }
  }

  return (
    <Sheet
      trigger={null}
      title={t(cancelling ? "cancelRequest" : `action.${command}`)}
      description={`\u2068${card.title}\u2069`}
      closeLabel={t("close")}
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) onDismiss();
      }}
      initialFocusRef={textFocus}
    >
      <form className={styles.form} onSubmit={submit}>
        {content}
        {error && (
          <p role="alert" className={styles.problem}>
            {t("couldNotSave")}
          </p>
        )}
        {!online && (
          <p role="status" className={styles.offline}>
            {t("offline")}
          </p>
        )}
        <div className={styles.formActions}>
          <Button
            type="submit"
            variant={command === "DROP" ? "danger" : "primary"}
            loading={pending}
            disabled={locked || !parsed.success}
          >
            {t(cancelling ? "cancelRequest" : `confirm.${command}`)}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function LinkedRequest({
  taskId,
  cards,
  query: { refetch, isFetching, isError },
  titleRef,
}: {
  taskId: string;
  cards: InboxCard[];
  query: Pick<
    ReturnType<typeof useInbox>,
    "refetch" | "isFetching" | "isError"
  >;
  titleRef: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations("Inbox");
  const unavailable = useRef<HTMLParagraphElement>(null);
  const focused = useRef(false);
  const [checked, setChecked] = useState(false);
  const ready = checked && !isFetching && !isError;
  const missing = !cards.some(({ id }) => id === taskId);

  useEffect(() => {
    let current = true;
    // A notification can arrive while this Inbox is already mounted.
    void refetch({ cancelRefetch: false }).then(() => {
      if (current) setChecked(true);
    });
    return () => {
      current = false;
    };
  }, [refetch]);

  useEffect(() => {
    if (!ready || focused.current) return;
    const target = missing ? unavailable.current : titleRef.current;
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center", inline: "nearest" });
      focused.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [missing, ready, titleRef]);

  return ready && missing ? (
    <p className={styles.requestUnavailable} ref={unavailable} tabIndex={-1}>
      {t("requestUnavailable")}
    </p>
  ) : null;
}

export function InboxScreen({
  actorId,
  initialData,
}: {
  actorId: string;
  initialData?: InboxDto;
}) {
  const t = useTranslations("Inbox");
  const locale = useLocale();
  const query = useInbox(actorId, initialData);
  const mutation = useInboxAction(actorId);
  const { tab: activeTab, taskId } = readInboxLocation(useSearchParams());
  const heading = useRef<HTMLHeadingElement>(null);
  const linkedTitle = useRef<HTMLHeadingElement>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const online = useSyncExternalStore(
    subscribeOnline,
    browserOnline,
    serverOnline,
  );
  const data = query.data;

  function selectTab(tab: string) {
    const url = new URL(window.location.href);
    url.searchParams.delete("task");
    if (tab === "sent") url.searchParams.set("tab", tab);
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }

  function closeAction() {
    const opener = selection?.opener;
    setSelection(null);
    requestAnimationFrame(() => {
      const target =
        opener?.isConnected && !opener.matches(":disabled")
          ? opener
          : heading.current;
      target?.focus({ preventScroll: true });
    });
  }
  const openAction: OpenAction = (command, card, opener) =>
    setSelection({ command, card, opener });

  return (
    <section className={styles.screen}>
      <h1 ref={heading} tabIndex={-1}>
        {t("title")}
      </h1>
      {query.isError && (
        <div className={styles.readProblem}>
          <p role="alert" className={styles.problem}>
            {t("unavailable")}
          </p>
          <Button
            size="md"
            onClick={() => void query.refetch()}
            disabled={!online}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {!data && query.isPending && online && (
        <Skeleton kind="row" label={t("loading")} />
      )}
      {data && (
        <Tabs.Root
          value={activeTab}
          onValueChange={selectTab}
          dir={locale === "ar" ? "rtl" : "ltr"}
        >
          <Tabs.List className={styles.tabs} aria-label={t("views")}>
            <Tabs.Trigger value="received" className={styles.tab}>
              {t("forMe")}
            </Tabs.Trigger>
            <Tabs.Trigger value="sent" className={styles.tab}>
              {t("sentByMe")}
            </Tabs.Trigger>
          </Tabs.List>
          {(["received", "sent"] as const).map((tab) => {
            const received = tab === "received";
            return (
              <Tabs.Content className={styles.panel} value={tab} key={tab}>
                {tab === activeTab && taskId && (
                  <LinkedRequest
                    key={taskId}
                    taskId={taskId}
                    cards={data[tab]}
                    query={query}
                    titleRef={linkedTitle}
                  />
                )}
                {received && data.received.length > 0 && (
                  <p className={styles.workload}>
                    {t("workload", {
                      count: data.workloadCount,
                      number: new Intl.NumberFormat(locale, {
                        numberingSystem: "latn",
                      }).format(data.workloadCount),
                    })}
                  </p>
                )}
                {data[tab].length > 0 ? (
                  <ul className={styles.cards}>
                    {data[tab].map((card) => (
                      <li key={card.id}>
                        <RequestCard
                          card={card}
                          received={received}
                          now={data.now}
                          online={online}
                          onOpen={openAction}
                          titleRef={
                            tab === activeTab && card.id === taskId
                              ? linkedTitle
                              : undefined
                          }
                        />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState
                    headingLevel={2}
                    title={t(received ? "receivedEmpty" : "sentEmpty")}
                    description={t(
                      received ? "receivedEmptyDetail" : "sentEmptyDetail",
                    )}
                  />
                )}
              </Tabs.Content>
            );
          })}
        </Tabs.Root>
      )}
      {selection && data && (
        <ActionSheet
          selection={selection}
          data={data}
          online={online}
          onDismiss={closeAction}
          onSubmit={(id, input) => mutation.mutateAsync({ id, input })}
          pending={mutation.isPending}
        />
      )}
    </section>
  );
}
