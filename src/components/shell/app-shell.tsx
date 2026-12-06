"use client";

import { ChevronDown, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import * as Direction from "radix-ui/direction";
import * as Popover from "radix-ui/popover";
import * as Tooltip from "radix-ui/tooltip";
import { useState, type ReactNode } from "react";
import { DesktopCapture } from "../../features/capture/composer";
import { Notifications } from "../../features/notifications/notifications";
import { disconnectDevicePush } from "../../features/push/device-disconnect";
import { ShortcutPreferenceProvider } from "../../features/search/keyboard-preference";
import { WorkspaceSearch } from "../../features/search/workspace-search";
import { BrandWordmark } from "../brand-wordmark";
import { PreferencesControls } from "../preferences-controls";
import { usePreferences } from "../preferences-provider";
import { Avatar } from "../ui/content";
import { Button } from "../ui/basic-controls";
import {
  ShellHint,
  ShellNavigation,
  type PinnedProject,
} from "./shell-navigation";
import styles from "./app-shell.module.css";
import { ConnectivityNotice } from "./connectivity-notice";

interface ShellUser {
  nameEn: string;
  nameAr: string | null;
}

export interface AppShellProps {
  actorId: string;
  user: ShellUser;
  inboxCount: number;
  pinnedProjects: readonly PinnedProject[];
  children: ReactNode;
}

function AccountMenu({
  actorId,
  user,
  phone = false,
}: {
  actorId: string;
  user: ShellUser;
  phone?: boolean;
}) {
  const t = useTranslations("Shell");
  const stats = useTranslations("PersonalStats");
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
              <Avatar name={name} userId={actorId} />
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
          <Popover.Close asChild>
            <Link
              href="/stats"
              prefetch={false}
              className={styles.accountStats}
            >
              {stats("title")}
            </Link>
          </Popover.Close>
          <Button
            id="shell-sign-out"
            className={styles.signOut}
            variant="secondary"
            loading={leaving}
            onClick={async () => {
              setLeaving(true);
              setFailed(false);
              try {
                const { signOut } = await import("next-auth/react");
                await disconnectDevicePush(actorId).catch(() => undefined);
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
  actorId,
  user,
  inboxCount,
  pinnedProjects,
  children,
}: AppShellProps) {
  const t = useTranslations("Shell");
  const app = useTranslations("App");
  const { preferences } = usePreferences();
  const presenting = usePathname() === "/review/present";
  return (
    <Direction.Provider dir={preferences.locale === "ar" ? "rtl" : "ltr"}>
      <ShortcutPreferenceProvider key={actorId} actorId={actorId}>
        <Tooltip.Provider delayDuration={300}>
          <div className={styles.shell}>
            <a href="#main-content" className={styles.skipLink}>
              {t("skipToContent")}
            </a>
            {!presenting && (
              <ShellNavigation
                inboxCount={inboxCount}
                pinnedProjects={pinnedProjects}
                accountMenu={<AccountMenu actorId={actorId} user={user} />}
              />
            )}
            <div className={styles.workspace}>
              <ConnectivityNotice presenting={presenting} />
              {!presenting && (
                <header className={styles.topbar}>
                  <div className={styles.phoneBrand}>
                    <BrandWordmark alt={app("brand")} />
                  </div>
                  <div className={styles.captureArea}>
                    <DesktopCapture />
                  </div>
                  <div className={styles.topbarActions}>
                    <WorkspaceSearch actorId={actorId} />
                    <Notifications actorId={actorId} />
                    <div className={styles.phoneAccount}>
                      <AccountMenu actorId={actorId} user={user} phone />
                    </div>
                  </div>
                </header>
              )}
              <main
                id="main-content"
                tabIndex={-1}
                className={styles.main}
                data-presentation={presenting || undefined}
              >
                {children}
              </main>
            </div>
          </div>
        </Tooltip.Provider>
      </ShortcutPreferenceProvider>
    </Direction.Provider>
  );
}
