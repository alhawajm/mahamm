"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { Card } from "../../components/ui/content";
import {
  Button,
  Field,
  Input,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import {
  isRaedatWorkEmail,
  issuedPersonalInvitationSchema,
  personalInvitationActorHeader,
  personalInvitationEmailInputSchema,
  personalInvitationListSchema,
  personalInvitationSchema,
  type PersonalInvitation,
  type PersonalInvitationList,
} from "../../lib/personal-invitations";
import { useCapture } from "../capture/provider";
import styles from "./personal-invitations.module.css";
import shell from "./settings.module.css";

const endpoint = "/api/me/invitations";
const pendingState = personalInvitationSchema.shape.state.enum.PENDING;

class InvitationRequestError extends Error {
  constructor(readonly status: number) {
    super("Invitation request failed.");
  }
}

function lostAccess(error: unknown) {
  return (
    error instanceof InvitationRequestError && [401, 403].includes(error.status)
  );
}

async function invitationRequest(
  actorId: string,
  path: string,
  input: RequestInit = {},
): Promise<unknown> {
  const headers = new Headers({ [personalInvitationActorHeader]: actorId });
  if (input.body) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...input, headers, cache: "no-store" });
  if (!response.ok) throw new InvitationRequestError(response.status);
  return response.json();
}

function InvitationExpiry({ expiresAt }: { expiresAt: string }) {
  const t = useTranslations("PersonalInvitations");
  const format = useFormatter();
  const expiry = format.dateTime(new Date(expiresAt), {
    timeZone: "Asia/Bahrain",
    calendar: "gregory",
    numberingSystem: "latn",
    dateStyle: "medium",
    timeStyle: "short",
  });
  return t.rich("expiry", {
    date: (chunks) => <time dateTime={expiresAt}>{chunks}</time>,
    expiry,
  });
}

function IssueInvitationSheet({
  actorId,
  online,
  onIssue,
  onClose,
  restoreFocus,
}: {
  actorId: string;
  online: boolean;
  onIssue: (invitation: PersonalInvitation) => void;
  onClose: () => void;
  restoreFocus: (event: Event) => void;
}) {
  const t = useTranslations("PersonalInvitations");
  const router = useRouter();
  const emailInput = useRef<HTMLInputElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<
    "invalidEmail" | "workEmail" | null
  >(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<
    "issueError" | "issueConflict" | "access" | null
  >(null);
  const [created, setCreated] = useState<{
    link: string;
    expiresAt: string;
  } | null>(null);
  const [copyStatus, setCopyStatus] = useState<
    "copied" | "copyManually" | null
  >(null);

  useEffect(() => {
    if (created) copyButton.current?.focus();
  }, [created]);

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || !navigator.onLine || inFlight.current) return;
    const parsed = personalInvitationEmailInputSchema.safeParse({ email });
    setProblem(null);
    if (!parsed.success) {
      setEmailError(isRaedatWorkEmail(email) ? "workEmail" : "invalidEmail");
      emailInput.current?.focus();
      return;
    }
    inFlight.current = true;
    setPending(true);
    try {
      const result = issuedPersonalInvitationSchema.parse(
        await invitationRequest(actorId, endpoint, {
          method: "POST",
          body: JSON.stringify(parsed.data),
        }),
      );
      const link = new URL("/invite", location.origin);
      link.hash = new URLSearchParams({ token: result.token }).toString();
      // The link remains only in this open sheet, separate from the cached list.
      setCreated({ link: link.href, expiresAt: result.invitation.expiresAt });
      onIssue(result.invitation);
    } catch (error) {
      if (lostAccess(error)) {
        setProblem("access");
        router.refresh();
      } else {
        setProblem(
          error instanceof InvitationRequestError && error.status === 409
            ? "issueConflict"
            : "issueError",
        );
      }
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  async function copy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.link);
      setCopyStatus("copied");
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      setCopyStatus("copyManually");
    }
  }

  return (
    <Sheet
      open
      trigger={<span hidden />}
      title={t(created ? "linkReady" : "invite")}
      description={t(created ? "shareInstructions" : "inviteInstructions")}
      closeLabel={t("close")}
      initialFocusRef={emailInput}
      onCloseAutoFocus={restoreFocus}
      onOpenChange={(open) => {
        if (!open && !inFlight.current) onClose();
      }}
    >
      {created ? (
        <div className={styles.form}>
          <Field id="personal-invitation-link" label={t("link")}>
            <Input
              id="personal-invitation-link"
              ref={linkInput}
              dir="ltr"
              type="url"
              readOnly
              value={created.link}
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
          <p className={shell.hint}>
            <InvitationExpiry expiresAt={created.expiresAt} />
          </p>
          <div className={shell.actions}>
            <Button
              variant="primary"
              ref={copyButton}
              onClick={() => void copy()}
            >
              {t("copy")}
            </Button>
            <span className={shell.hint} role="status">
              {copyStatus ? t(copyStatus) : ""}
            </span>
          </div>
        </div>
      ) : (
        <form
          className={styles.form}
          onSubmit={(event) => void issue(event)}
          noValidate
          aria-busy={pending}
        >
          <Field
            id="personal-invitation-email"
            label={t("email")}
            error={emailError ? t(emailError) : undefined}
          >
            <Input
              id="personal-invitation-email"
              ref={emailInput}
              type="email"
              autoComplete="off"
              required
              disabled={pending}
              value={email}
              invalid={emailError !== null}
              aria-describedby={
                emailError
                  ? fieldDescriptionId("personal-invitation-email")
                  : undefined
              }
              onChange={(event) => {
                setEmail(event.currentTarget.value);
                setEmailError(null);
                setProblem(null);
              }}
            />
          </Field>
          {!online ? (
            <p className={shell.offline} role="status">
              {t("offline")}
            </p>
          ) : problem ? (
            <p className={shell.error} role="alert">
              {t(problem)}
            </p>
          ) : null}
          <div className={shell.actions}>
            <Button
              variant="primary"
              type="submit"
              disabled={!online}
              loading={pending}
            >
              {t("createLink")}
            </Button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

export function PersonalInvitationsScreen({
  actorId,
  initial,
}: {
  actorId: string;
  initial: PersonalInvitationList;
}) {
  const t = useTranslations("PersonalInvitations");
  const router = useRouter();
  const { online } = useCapture();
  const cache = useQueryClient();
  const opener = useRef<HTMLButtonElement>(null);
  const [issuing, setIssuing] = useState(false);
  const queryKey = ["personal-invitations", actorId] as const;
  const list = useQuery({
    queryKey,
    initialData: initial,
    enabled: online,
    refetchOnWindowFocus: "always",
    refetchInterval: 60_000,
    retry: false,
    queryFn: async ({ signal }) =>
      personalInvitationListSchema.parse(
        await invitationRequest(actorId, endpoint, { signal }),
      ),
  });
  const accessLost = lostAccess(list.error);

  async function updateList(invitation: PersonalInvitation) {
    await cache.cancelQueries({ queryKey });
    cache.setQueryData<PersonalInvitationList>(
      queryKey,
      (current = initial) => {
        const invitations = current.invitations.some(
          ({ id }) => id === invitation.id,
        )
          ? current.invitations.map((item) =>
              item.id === invitation.id ? invitation : item,
            )
          : [invitation, ...current.invitations];
        return { invitations };
      },
    );
  }

  const cancel = useMutation({
    networkMode: "always",
    mutationFn: async (id: string) => {
      if (!navigator.onLine) throw new Error("Offline.");
      return personalInvitationSchema.parse(
        await invitationRequest(
          actorId,
          `${endpoint}/${encodeURIComponent(id)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ action: "REVOKE" }),
          },
        ),
      );
    },
    onSuccess: async (invitation) => {
      await updateList(invitation);
      opener.current?.focus({ preventScroll: true });
    },
    onError: (error) => {
      if (lostAccess(error)) router.refresh();
      else if (
        error instanceof InvitationRequestError &&
        [404, 409].includes(error.status)
      )
        void list.refetch();
    },
  });
  const cancelProblem = lostAccess(cancel.error) ? "access" : "cancelError";
  const invitations = list.data.invitations;

  return (
    <div className={shell.screen}>
      <Link href="/settings" className={styles.back}>
        <DirectionalIcon name="arrow-left" size={18} />
        {t("back")}
      </Link>
      <header className={styles.heading}>
        <h1>{t("title")}</h1>
        {!accessLost && (
          <Button
            variant="primary"
            ref={opener}
            onClick={() => setIssuing(true)}
          >
            {t("invite")}
          </Button>
        )}
      </header>
      {!online && !issuing && (
        <p className={shell.offline} role="status">
          {t("offline")}
        </p>
      )}
      {accessLost ? (
        <p className={shell.error} role="alert">
          {t("access")}
        </p>
      ) : (
        <Card className={shell.card}>
          {list.isError && (
            <p className={shell.error} role="alert">
              {t("listError")}
            </p>
          )}
          {invitations.length === 0 ? (
            <p className={shell.hint}>{t("empty")}</p>
          ) : (
            <ul className={styles.list} role="list">
              {invitations.map((invitation) => (
                <li key={invitation.id} className={styles.row}>
                  <div className={styles.summary}>
                    <span>
                      <bdi dir="ltr">{invitation.email}</bdi>
                    </span>
                    <span className={shell.hint}>
                      {t(`states.${invitation.state}`)}
                    </span>
                    <span className={shell.hint}>
                      <InvitationExpiry expiresAt={invitation.expiresAt} />
                    </span>
                  </div>
                  {invitation.state === pendingState && (
                    <Button
                      variant="ghost"
                      disabled={!online || cancel.isPending}
                      loading={
                        cancel.isPending && cancel.variables === invitation.id
                      }
                      aria-label={t("cancelFor", { email: invitation.email })}
                      onClick={() => cancel.mutate(invitation.id)}
                    >
                      {t("cancel")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {cancel.isError ? (
            <p className={shell.error} role="alert">
              {t(cancelProblem)}
            </p>
          ) : (
            <p className={shell.hint} role="status">
              {cancel.isSuccess ? t("canceled") : ""}
            </p>
          )}
        </Card>
      )}
      {issuing && !accessLost && (
        <IssueInvitationSheet
          actorId={actorId}
          online={online}
          onIssue={(invitation) => void updateList(invitation)}
          onClose={() => setIssuing(false)}
          restoreFocus={(event) => {
            if (!opener.current?.isConnected) return;
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}
