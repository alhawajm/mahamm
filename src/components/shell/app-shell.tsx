"use client";

import { Bell, ChevronDown, Search, X } from "lucide-react";
import { signOut } from "next-auth/react";
import { useTranslations } from "next-intl";
import * as Direction from "radix-ui/direction";
import * as Popover from "radix-ui/popover";
import * as Tooltip from "radix-ui/tooltip";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { BrandWordmark } from "../brand-wordmark";
import { PreferencesControls } from "../preferences-controls";
import { usePreferences } from "../preferences-provider";
import { Avatar } from "../ui/content";
import { Button, Input } from "../ui/controls";
import {
  FeaturePlaceholder,
  ShellHint,
  ShellNavigation,
  type PinnedProject,
  type ShellUser,
} from "./shell-navigation";
import styles from "./app-shell.module.css";
import { ConnectivityNotice } from "./connectivity-notice";

export interface AppShellProps {
  user: ShellUser;
  inboxCount: number;
  pinnedProjects: readonly PinnedProject[];
  children: ReactNode;
}

function AccountMenu({
  user,
  phone = false,
}: {
  user: ShellUser;
  phone?: boolean;
}) {
  const t = useTranslations("Shell");
  const { preferences } = usePreferences();
  const [leaving, setLeaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const name =
    preferences.locale === "ar" && user.nameAr?.trim()
      ? user.nameAr
      : user.nameEn;
  return (
    <Popover.Root>
      <ShellHint label={t("accountMenu")}>
        <Popover.Trigger asChild>
          <Button
            id={phone ? "phone-account-menu-trigger" : "account-menu-trigger"}
            variant="ghost"
            className={styles.accountTrigger}
            aria-description={t("accountMenu")}
          >
            <span className={styles.accountAvatar} aria-hidden="true">
              <Avatar name={name} />
            </span>
            <span className={styles.accountName}>
              <bdi dir="auto">{name}</bdi>
            </span>
            <ChevronDown
              className={styles.accountChevron}
              size={16}
              aria-hidden="true"
              strokeWidth={1.75}
            />
          </Button>
        </Popover.Trigger>
      </ShellHint>
      <Popover.Portal>
        <Popover.Content
          className={styles.accountContent}
          sideOffset={8}
          collisionPadding={16}
          align="start"
          aria-label={t("accountTitle")}
          dir={preferences.locale === "ar" ? "rtl" : "ltr"}
        >
          <div className={styles.accountHeader}>
            <h2>{t("accountTitle")}</h2>
            <Popover.Close asChild>
              <Button
                variant="ghost"
                aria-label={t("close")}
                title={t("close")}
              >
                <X size={20} aria-hidden="true" strokeWidth={1.75} />
              </Button>
            </Popover.Close>
          </div>
          <p className={styles.accountDescription}>{t("accountDescription")}</p>
          <PreferencesControls />
          <Button
            id="shell-sign-out"
            className={styles.signOut}
            variant="secondary"
            loading={leaving}
            onClick={async () => {
              setLeaving(true);
              setFailed(false);
              try {
                await signOut({ redirectTo: "/sign-in" });
              } catch {
                setFailed(true);
                setLeaving(false);
              }
            }}
          >
            {t("signOut")}
          </Button>
          {failed && (
            <p className={styles.error} role="alert">
              {t("signOutError")}
            </p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function AppShell({
  user,
  inboxCount,
  pinnedProjects,
  children,
}: AppShellProps) {
  const t = useTranslations("Shell");
  const { preferences } = usePreferences();
  const capture = useRef<HTMLInputElement>(null);
  const helperId = useId();
  useEffect(() => {
    let requested = false;
    try {
      requested = sessionStorage.getItem("mahamm:entry-focus") === "1";
      sessionStorage.removeItem("mahamm:entry-focus");
    } catch {
      /* Entry still works without a transient focus hint. */
    }
    if (requested) {
      const target = window.matchMedia("(min-width: 640px)").matches
        ? capture.current
        : document.getElementById("phone-capture-trigger");
      target?.focus({ preventScroll: true });
    }
  }, []);
  useEffect(() => {
    const focusCapture = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        !(event.code === "KeyN" || (event.code === "Slash" && !event.shiftKey))
      )
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          'input, textarea, select, [contenteditable], [role="textbox"]',
        )
      )
        return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (!capture.current?.getClientRects().length) return;
      event.preventDefault();
      capture.current.focus();
    };
    document.addEventListener("keydown", focusCapture);
    return () => document.removeEventListener("keydown", focusCapture);
  }, []);

  return (
    <Direction.Provider dir={preferences.locale === "ar" ? "rtl" : "ltr"}>
      <Tooltip.Provider delayDuration={300}>
        <div className={styles.shell}>
          <a href="#main-content" className={styles.skipLink}>
            {t("skipToContent")}
          </a>
          <ShellNavigation
            user={user}
            inboxCount={inboxCount}
            pinnedProjects={pinnedProjects}
            accountMenu={<AccountMenu user={user} />}
          />
          <div className={styles.workspace}>
            <ConnectivityNotice />
            <header className={styles.topbar}>
              <div className={styles.phoneBrand}>
                <BrandWordmark
                  alt={t("brand")}
                  className={styles.phoneWordmark}
                />
                <span>{t("productName")}</span>
              </div>
              <div className={styles.captureArea}>
                <Input
                  id="shell-capture"
                  dir={preferences.locale === "ar" ? "rtl" : "ltr"}
                  ref={capture}
                  className={styles.captureInput}
                  readOnly
                  aria-disabled="true"
                  aria-label={t("captureLabel")}
                  aria-describedby={helperId}
                  aria-keyshortcuts="N /"
                  placeholder={t("capturePlaceholder")}
                />
                <p id={helperId} className={styles.captureHelp}>
                  {t("captureSoon")}
                </p>
              </div>
              <div className={styles.topbarActions}>
                <FeaturePlaceholder
                  kind="search"
                  trigger={
                    <Button variant="ghost" aria-label={t("search")}>
                      <Search size={20} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  }
                />
                <FeaturePlaceholder
                  kind="notifications"
                  trigger={
                    <Button variant="ghost" aria-label={t("notifications")}>
                      <Bell size={20} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  }
                />
                <div className={styles.phoneAccount}>
                  <AccountMenu user={user} phone />
                </div>
              </div>
            </header>
            <main id="main-content" tabIndex={-1} className={styles.main}>
              {children}
            </main>
          </div>
        </div>
      </Tooltip.Provider>
    </Direction.Provider>
  );
}
