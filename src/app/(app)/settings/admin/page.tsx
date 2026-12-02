import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  Building2,
  CalendarDays,
  HeartPulse,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { DirectionalIcon } from "../../../../components/directional-icon";
import shell from "../../../../components/shell/route-placeholder.module.css";
import settingsStyles from "../../../../features/settings/settings.module.css";
import { can } from "../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../server/entry-context";

export default async function AdminPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "admin.manage")) forbidden();
  const [t, pages, management, holidays, thresholds, system] =
    await Promise.all([
      getTranslations("AdminMail"),
      getTranslations("Pages"),
      getTranslations("AdminSettings"),
      getTranslations("AdminHolidays"),
      getTranslations("AdminThresholds"),
      getTranslations("AdminSystem"),
    ]);
  const destinations = [
    { href: "users", label: management("users"), icon: Users },
    { href: "departments", label: management("departments"), icon: Building2 },
    { href: "holidays", label: holidays("title"), icon: CalendarDays },
    { href: "thresholds", label: thresholds("title"), icon: SlidersHorizontal },
    { href: "system", label: system("title"), icon: HeartPulse },
  ];
  return (
    <section className={shell.page}>
      <h1 className={shell.title}>{pages("admin.title")}</h1>
      <nav
        className={settingsStyles.adminLinks}
        aria-label={pages("admin.title")}
      >
        {destinations.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={`/settings/admin/${href}`}
            className={settingsStyles.adminLink}
          >
            <Icon size={20} aria-hidden="true" />
            <span>{label}</span>
            <DirectionalIcon name="chevron-right" size={18} />
          </Link>
        ))}
      </nav>
      <div>
        <Link href="/settings" className={shell.back}>
          <DirectionalIcon name="arrow-left" size={18} aria-hidden="true" />
          {t("back")}
        </Link>
      </div>
    </section>
  );
}
