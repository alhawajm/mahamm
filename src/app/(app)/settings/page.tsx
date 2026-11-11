import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { RoutePlaceholder } from "../../../components/shell/route-placeholder";
import styles from "../../../components/shell/route-placeholder.module.css";
import { can } from "../../../server/auth/permissions";
import { requireCompletedEntry } from "../../../server/entry-context";

export default async function SettingsPage() {
  const { actor } = await requireCompletedEntry();
  const t = await getTranslations("Pages");
  return (
    <RoutePlaceholder
      page="settings"
      action={
        can(actor, "admin.manage") ? (
          <Link href="/settings/admin" className={styles.primary}>
            {t("admin.title")}
          </Link>
        ) : undefined
      }
    />
  );
}
