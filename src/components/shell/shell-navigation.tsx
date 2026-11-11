"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  CalendarDays,
  ChevronDown,
  Ellipsis,
  Folder,
  Inbox,
  LayoutDashboard,
  Plus,
  Settings,
  Sun,
  Users,
  type LucideIcon,
} from "lucide-react";
import * as Tooltip from "radix-ui/tooltip";
import { useId, useState, type ReactNode } from "react";
import { BrandWordmark } from "../brand-wordmark";
import { DirectionalIcon } from "../directional-icon";
import { usePreferences } from "../preferences-provider";
import { Button } from "../ui/controls";
import { Sheet } from "../ui/overlays";
import styles from "./shell-navigation.module.css";

export interface ShellUser {
  nameEn: string;
  nameAr: string | null;
  role: "MEMBER" | "MANAGER" | "EXECUTIVE" | "ADMIN";
}

export interface PinnedProject {
  id: string;
  name: string;
}

interface NavigationItem {
  key:
    | "myDay"
    | "inbox"
    | "team"
    | "projects"
    | "review"
    | "overview"
    | "settings";
  href: string;
  icon: LucideIcon;
}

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

/** Honest shell affordance only: no fields, fake results or data mutations. */
export function FeaturePlaceholder({
  kind,
  trigger,
}: {
  kind: "capture" | "search" | "notifications";
  trigger: ReactNode;
}) {
  const t = useTranslations("Shell");
  const label = t(kind === "capture" ? "captureLabel" : kind);
  return (
    <Tooltip.Root>
      <Sheet
        trigger={<Tooltip.Trigger asChild>{trigger}</Tooltip.Trigger>}
        title={t(`${kind}Title`)}
        description={t(`${kind}Description`)}
        closeLabel={t("close")}
      >
        {null}
      </Sheet>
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
  user,
  inboxCount,
  pinnedProjects,
  accountMenu,
}: {
  user: ShellUser;
  inboxCount: number;
  pinnedProjects: readonly PinnedProject[];
  accountMenu: ReactNode;
}) {
  const t = useTranslations("Shell");
  const { preferences } = usePreferences();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [pinsOpen, setPinsOpen] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const pinsId = useId();
  const badgeId = useId();
  const elevated =
    user.role === "MANAGER" ||
    user.role === "EXECUTIVE" ||
    user.role === "ADMIN";
  const number = new Intl.NumberFormat(preferences.locale, {
    numberingSystem: "latn",
  });
  const primary: NavigationItem[] = [
    { key: "myDay", href: "/", icon: Sun },
    { key: "inbox", href: "/inbox", icon: Inbox },
    { key: "team", href: "/team", icon: Users },
    { key: "projects", href: "/projects", icon: Folder },
    { key: "review", href: "/review", icon: CalendarDays },
    ...(elevated
      ? [{ key: "overview" as const, href: "/overview", icon: LayoutDashboard }]
      : []),
  ];
  const settings: NavigationItem = {
    key: "settings",
    href: "/settings",
    icon: Settings,
  };
  const more = [
    ...primary.filter((item) =>
      ["projects", "review", "overview"].includes(item.key),
    ),
    settings,
  ];

  function badge(
    key: NavigationItem["key"],
    location: "sidebar" | "bottom" = "sidebar",
  ) {
    return key === "inbox" && inboxCount > 0 ? (
      <bdi id={`${badgeId}-${location}`} className={styles.badge}>
        {number.format(inboxCount)}
      </bdi>
    ) : null;
  }

  function link(item: NavigationItem, inSheet = false) {
    const Icon = item.icon;
    const active = selected(pathname, item.href);
    return (
      <Link
        href={item.href}
        className={styles.navLink}
        data-active={active || undefined}
        aria-current={
          (item.key === "projects" ? pathname === item.href : active)
            ? "page"
            : undefined
        }
        aria-label={t(item.key)}
        aria-describedby={
          item.key === "inbox" && inboxCount > 0
            ? `${badgeId}-sidebar`
            : undefined
        }
        onClick={inSheet ? () => setMoreOpen(false) : undefined}
      >
        <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
        <span className={styles.navLabel}>{t(item.key)}</span>
        {badge(item.key)}
      </Link>
    );
  }

  return (
    <>
      <aside className={styles.sidebar} data-collapsed={collapsed || undefined}>
        <div className={styles.identity}>
          <Link
            href="/"
            className={styles.brandLink}
            aria-label={t("productName")}
          >
            <span className={styles.fullBrand}>
              <BrandWordmark alt={t("brand")} className={styles.wordmark} />
              <strong>{t("productName")}</strong>
            </span>
            <Image
              className={styles.compactBrand}
              src="/brand/raedat-app-icon.svg"
              alt={t("brand")}
              width={32}
              height={32}
              unoptimized
            />
          </Link>
        </div>
        <nav className={styles.navigation} aria-label={t("navigationLabel")}>
          {primary.map((item) => {
            const showPins =
              item.key === "projects" && pinnedProjects.length > 0;
            return (
              <div key={item.key}>
                <div className={styles.projectRow}>
                  <ShellHint label={t(item.key)}>{link(item)}</ShellHint>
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
          <ShellHint label={t("settings")}>{link(settings)}</ShellHint>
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
        {primary.slice(0, 2).map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.key}
              href={item.href}
              className={styles.bottomItem}
              aria-label={t(item.key)}
              aria-current={selected(pathname, item.href) ? "page" : undefined}
              aria-describedby={
                item.key === "inbox" && inboxCount > 0
                  ? `${badgeId}-bottom`
                  : undefined
              }
            >
              <span className={styles.bottomIcon}>
                <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
                {badge(item.key, "bottom")}
              </span>
              <span>{t(item.key)}</span>
            </Link>
          );
        })}
        <FeaturePlaceholder
          kind="capture"
          trigger={
            <button
              id="phone-capture-trigger"
              type="button"
              className={`${styles.bottomItem} ${styles.capture}`}
              aria-label={t("captureLabel")}
            >
              <span className={styles.captureCircle}>
                <Plus size={24} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span>{t("captureLabel")}</span>
            </button>
          }
        />
        <Link
          href="/team"
          className={styles.bottomItem}
          aria-current={selected(pathname, "/team") ? "page" : undefined}
        >
          <span className={styles.bottomIcon}>
            <Users size={20} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <span>{t("team")}</span>
        </Link>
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
              data-active={
                more.some((item) => selected(pathname, item.href)) || undefined
              }
            >
              <span className={styles.bottomIcon}>
                <Ellipsis size={20} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span>{t("more")}</span>
            </button>
          }
        >
          <nav className={styles.moreNavigation} aria-label={t("moreTitle")}>
            {more.map((item) => (
              <div key={item.key}>{link(item, true)}</div>
            ))}
          </nav>
        </Sheet>
      </nav>
    </>
  );
}
