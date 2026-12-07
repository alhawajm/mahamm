"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  CalendarDays,
  ChevronDown,
  Ellipsis,
  Folder,
  House,
  Inbox,
  Settings,
  Users,
} from "lucide-react";
import * as Tooltip from "radix-ui/tooltip";
import { useId, useState, type ReactNode } from "react";
import { PhoneCapture } from "../../features/capture/composer";
import { myRequestsPath } from "../../lib/workspace-links";
import { BrandWordmark } from "../brand-wordmark";
import { DirectionalIcon } from "../directional-icon";
import { usePreferences } from "../preferences-provider";
import { Button } from "../ui/basic-controls";
import { Sheet } from "../ui/overlays";
import styles from "./shell-navigation.module.css";

export interface PinnedProject {
  id: string;
  name: string;
}

const destinations = {
  home: { href: "/", icon: House },
  inbox: { href: "/inbox", icon: Inbox },
  calendar: { href: "/calendar", icon: CalendarDays },
  projects: { href: "/projects", icon: Folder },
  team: { href: "/team", icon: Users },
  settings: { href: "/settings", icon: Settings },
} as const;
type NavigationKey = keyof typeof destinations;
const primary = ["home", "inbox", "calendar", "projects", "team"] as const;
const more = ["projects", "team", "settings"] as const;
const homePages = [
  "/my-tasks",
  myRequestsPath,
  "/review",
  "/overview",
] as const;

export function ShellHint({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className={styles.tooltip} side="top" sideOffset={8}>
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function selected(pathname: string, href: string) {
  return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
}

export function ShellNavigation({
  inboxCount,
  pinnedProjects,
  accountMenu,
}: {
  inboxCount: number;
  pinnedProjects: readonly PinnedProject[];
  accountMenu: ReactNode;
}) {
  const t = useTranslations("Shell");
  const app = useTranslations("App");
  const brandName = app("brand");
  const { preferences } = usePreferences();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [pinsOpen, setPinsOpen] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const pinsId = useId();
  const number = new Intl.NumberFormat(preferences.locale, {
    numberingSystem: "latn",
  });

  function badge(key: NavigationKey) {
    return key === "inbox" && inboxCount > 0 ? (
      <bdi className={styles.badge}>{number.format(inboxCount)}</bdi>
    ) : null;
  }

  function navigationName(key: NavigationKey, badgeFirst = false) {
    if (key !== "inbox" || inboxCount <= 0) return t(key);
    return t(badgeFirst ? "inboxBadgeFirst" : "inboxBadgeLast", {
      count: inboxCount,
      number: number.format(inboxCount),
    });
  }

  function isActive(key: NavigationKey) {
    return (
      selected(pathname, destinations[key].href) ||
      (key === "home" && homePages.some((href) => selected(pathname, href)))
    );
  }

  function currentPage(key: NavigationKey) {
    return (
      key === "home" || key === "projects"
        ? pathname === destinations[key].href
        : isActive(key)
    )
      ? "page"
      : undefined;
  }

  function link(key: NavigationKey, inSheet = false) {
    const { href, icon: Icon } = destinations[key];
    return (
      <Link
        href={href}
        className={styles.navLink}
        data-active={isActive(key) || undefined}
        aria-current={currentPage(key)}
        aria-label={navigationName(key)}
        onClick={inSheet ? () => setMoreOpen(false) : undefined}
      >
        <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
        <span className={styles.navLabel}>{t(key)} </span>
        {badge(key)}
      </Link>
    );
  }

  function phoneLink(key: NavigationKey) {
    const { href, icon: Icon } = destinations[key];
    return (
      <Link
        href={href}
        className={styles.bottomItem}
        data-active={isActive(key) || undefined}
        aria-label={navigationName(key, true)}
        aria-current={currentPage(key)}
      >
        <span className={styles.bottomIcon}>
          <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
          {badge(key)}
        </span>
        <span> {t(key)}</span>
      </Link>
    );
  }

  return (
    <>
      <aside className={styles.sidebar} data-collapsed={collapsed || undefined}>
        <div className={styles.identity}>
          <Link href="/" className={styles.brandLink} aria-label={brandName}>
            <span className={styles.fullBrand}>
              <BrandWordmark alt={brandName} />
            </span>
            <span className={styles.compactBrand}>
              <BrandWordmark alt={brandName} compact />
            </span>
          </Link>
        </div>
        <nav className={styles.navigation} aria-label={t("navigationLabel")}>
          {primary.map((key) => {
            const showPins = key === "projects" && pinnedProjects.length > 0;
            return (
              <div key={key}>
                <div className={styles.projectRow}>
                  <ShellHint label={t(key)}>{link(key)}</ShellHint>
                  {showPins && (
                    <Button
                      variant="ghost"
                      className={styles.pinsToggle}
                      aria-expanded={pinsOpen}
                      aria-controls={pinsId}
                      aria-label={t(pinsOpen ? "hidePinned" : "showPinned")}
                      onClick={() => setPinsOpen(!pinsOpen)}
                    >
                      {pinsOpen ? (
                        <ChevronDown
                          size={16}
                          aria-hidden="true"
                          strokeWidth={1.75}
                        />
                      ) : (
                        <DirectionalIcon name="chevron-right" size={16} />
                      )}
                    </Button>
                  )}
                </div>
                {showPins && (
                  <ul
                    id={pinsId}
                    className={styles.pinnedProjects}
                    hidden={!pinsOpen}
                    aria-label={t("pinnedProjects")}
                  >
                    {pinnedProjects.map((project) => {
                      const href = `/projects/${encodeURIComponent(project.id)}`;
                      return (
                        <li key={project.id}>
                          <Link
                            href={href}
                            className={styles.pinnedLink}
                            aria-current={
                              selected(pathname, href) ? "page" : undefined
                            }
                          >
                            <bdi dir="auto">{project.name}</bdi>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </nav>
        <div className={styles.sidebarFooter}>
          <ShellHint label={t("settings")}>{link("settings")}</ShellHint>
          {accountMenu}
          <ShellHint label={t(collapsed ? "expandSidebar" : "collapseSidebar")}>
            <Button
              variant="ghost"
              className={styles.collapseToggle}
              aria-label={t(collapsed ? "expandSidebar" : "collapseSidebar")}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
            >
              <DirectionalIcon
                name={collapsed ? "chevron-right" : "chevron-left"}
                size={20}
              />
              <span className={styles.navLabel}>
                {t(collapsed ? "expandSidebar" : "collapseSidebar")}
              </span>
            </Button>
          </ShellHint>
        </div>
      </aside>
      <nav
        className={styles.bottomNavigation}
        aria-label={t("navigationLabel")}
      >
        {phoneLink("home")}
        {phoneLink("inbox")}
        <PhoneCapture />
        {phoneLink("calendar")}
        <Sheet
          open={moreOpen}
          onOpenChange={setMoreOpen}
          title={t("moreTitle")}
          description={t("moreDescription")}
          closeLabel={t("close")}
          trigger={
            <button
              type="button"
              className={styles.bottomItem}
              data-active={more.some(isActive) || undefined}
            >
              <span className={styles.bottomIcon}>
                <Ellipsis size={20} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span>{t("more")}</span>
            </button>
          }
        >
          <nav className={styles.moreNavigation} aria-label={t("moreTitle")}>
            {more.map((key) => (
              <div key={key}>{link(key, true)}</div>
            ))}
          </nav>
        </Sheet>
      </nav>
    </>
  );
}
