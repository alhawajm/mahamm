"use client";

import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { signIn } from "next-auth/react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import entry from "../../components/entry/entry.module.css";
import {
  Button,
  Field,
  Input,
  fieldDescriptionId,
} from "../../components/ui/controls";
import { readMailReturnTo } from "../../lib/mail-links";
import { personalInvitationTokenSchema } from "../../lib/personal-invitations";
import {
  personalDisplayNameSchema,
  personalPasskeyOptionsPath,
  personalPasskeyProviderId,
  type PersonalPasskeyRequest,
} from "../../lib/personal-passkeys";
import styles from "./personal-access.module.css";

type Problem = "inviteInvalid" | "unsupported" | "passkeyError" | "signInError";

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

class UnavailableInvitation extends Error {}

async function requestPasskeyOptions<T extends { challenge: string }>(
  input: PersonalPasskeyRequest,
): Promise<T> {
  const response = await fetch(personalPasskeyOptionsPath, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(input),
  });
  if (response.status === 404 && input.kind === "registration")
    throw new UnavailableInvitation();
  if (!response.ok) throw new Error("Passkey options are unavailable.");
  const payload: { options?: T } | null = await response.json();
  if (typeof payload?.options?.challenge !== "string")
    throw new Error("Invalid passkey options.");
  return payload.options;
}

export function usePersonalAccess(destination: string) {
  const online = useSyncExternalStore(
    subscribeOnline,
    browserOnline,
    serverOnline,
  );
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function start(input: PersonalPasskeyRequest) {
    if (pending.current || !navigator.onLine) return;
    if (!browserSupportsWebAuthn()) {
      setProblem("unsupported");
      return;
    }
    pending.current = true;
    setBusy(true);
    setProblem(null);
    const redirectTo = readMailReturnTo(destination) ?? "/";
    try {
      const proof =
        input.kind === "registration"
          ? await startRegistration({
              optionsJSON: await requestPasskeyOptions(input),
            })
          : await startAuthentication({
              optionsJSON: await requestPasskeyOptions(input),
            });
      const result = await signIn(personalPasskeyProviderId, {
        proof: JSON.stringify(proof),
        redirect: false,
        redirectTo,
      });
      if (!result?.ok || result.error || !result.url)
        throw new Error("Passkey sign-in failed.");
      // Navigate to the app's chosen destination rather than the response URL.
      window.location.assign(redirectTo);
    } catch (error) {
      setProblem(
        error instanceof UnavailableInvitation
          ? "inviteInvalid"
          : input.kind === "registration"
            ? "passkeyError"
            : "signInError",
      );
      pending.current = false;
      setBusy(false);
    }
  }

  return { busy, online, problem, start };
}

type InviteAccess = "available" | "unavailable" | "signedIn";

export function PersonalInvitation({ access }: { access: InviteAccess }) {
  const t = useTranslations("PersonalAccess");
  const token = useRef<string | null>(null);
  const [link, setLink] = useState<"preparing" | "valid" | "invalid">(
    "preparing",
  );
  const [nameInvalid, setNameInvalid] = useState(false);
  const { busy, online, problem, start } = usePersonalAccess("/");
  const nameId = "invite-display-name";

  useEffect(() => {
    const url = new URL(window.location.href);
    if (access !== "available") token.current = null;
    if (url.hash) {
      const fragment = new URLSearchParams(url.hash.slice(1));
      const parsed = personalInvitationTokenSchema.safeParse(
        fragment.get("token"),
      );
      if (access === "available" && fragment.size === 1 && parsed.success)
        token.current = parsed.data;
    }
    if (url.hash || url.search)
      window.history.replaceState(null, "", "/invite");
    const ready = token.current !== null;
    queueMicrotask(() => setLink(ready ? "valid" : "invalid"));
  }, [access]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access !== "available" || !token.current) return;
    const data = new FormData(event.currentTarget);
    const name = personalDisplayNameSchema.safeParse(data.get("displayName"));
    if (!name.success) {
      setNameInvalid(true);
      const field = event.currentTarget.elements.namedItem("displayName");
      if (field instanceof HTMLInputElement) field.focus();
      return;
    }
    void start({
      kind: "registration",
      token: token.current,
      displayName: name.data,
    });
  }

  const invalid = link === "invalid" || problem === "inviteInvalid";
  return (
    <section className={entry.stack} aria-labelledby="personal-invite-heading">
      <h2 id="personal-invite-heading" className={styles.heading}>
        {t("inviteTitle")}
      </h2>
      {access !== "available" ? (
        <p className={entry.hint} role="status">
          {t(access === "signedIn" ? "signedIn" : "inviteUnavailable")}
        </p>
      ) : invalid ? (
        <p className={entry.error} role="alert">
          {t("inviteInvalid")}
        </p>
      ) : link === "preparing" ? (
        <p className={entry.hint} role="status">
          {t("preparing")}
        </p>
      ) : (
        <form
          className={entry.stack}
          onSubmit={submit}
          aria-busy={busy}
          noValidate
        >
          <p className={entry.hint}>{t("inviteDescription")}</p>
          <Field
            id={nameId}
            label={t("displayName")}
            error={nameInvalid ? t("invalidName") : undefined}
          >
            <Input
              id={nameId}
              name="displayName"
              autoComplete="name"
              required
              maxLength={100}
              disabled={busy}
              invalid={nameInvalid}
              aria-describedby={
                nameInvalid ? fieldDescriptionId(nameId) : undefined
              }
              onChange={() => setNameInvalid(false)}
            />
          </Field>
          {online ? (
            problem && (
              <p className={entry.error} role="alert">
                {t(problem)}
              </p>
            )
          ) : (
            <p className={entry.hint} role="status">
              {t("offline")}
            </p>
          )}
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={!online}
          >
            {t("createPasskey")}
          </Button>
        </form>
      )}
      <Link
        className={styles.back}
        href={access === "signedIn" ? "/" : "/sign-in"}
      >
        {t(access === "signedIn" ? "myDay" : "back")}
      </Link>
    </section>
  );
}
