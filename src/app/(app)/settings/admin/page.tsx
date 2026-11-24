import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Building2, Users } from "lucide-react";
import { DirectionalIcon } from "../../../../components/directional-icon";
import shell from "../../../../components/shell/route-placeholder.module.css";
import { TestEmail } from "../../../../features/admin-mail/test-email";
import styles from "../../../../features/admin-mail/test-email.module.css";
import settingsStyles from "../../../../features/settings/settings.module.css";
import { can } from "../../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../../server/entry-context";
import { getMailRuntime } from "../../../../server/notify/mail-runtime";

export default async function AdminPage() {
  const { actor } = await requireCompletedEntry();
  if (!can(actor, "admin.manage")) forbidden();
  const [t, pages, management] = await Promise.all([
    getTranslations("AdminMail"),
    getTranslations("Pages"),
    getTranslations("AdminSettings"),
  ]);
  return (
    <section className={shell.page}>
      <h1 className={shell.title}>{pages("admin.title")}</h1>
      <nav
        className={settingsStyles.adminLinks}
        aria-label={pages("admin.title")}
      >
        <Link href="/settings/admin/users" className={settingsStyles.adminLink}>
          <Users size={20} aria-hidden="true" />
          <span>{management("users")}</span>
          <DirectionalIcon name="chevron-right" size={18} />
        </Link>
        <Link
          href="/settings/admin/departments"
          className={settingsStyles.adminLink}
        >
          <Building2 size={20} aria-hidden="true" />
          <span>{management("departments")}</span>
          <DirectionalIcon name="chevron-right" size={18} />
        </Link>
      </nav>
      <section className={styles.card} aria-labelledby="admin-system">
        <h2 id="admin-system">{t("system")}</h2>
        <p>{t("description")}</p>
        <TestEmail actorId={actor.id} available={Boolean(getMailRuntime())} />
      </section>
      <div>
        <Link href="/settings" className={shell.back}>
          <DirectionalIcon name="arrow-left" size={18} aria-hidden="true" />
          {t("back")}
        </Link>
      </div>
    </section>
  );
}
