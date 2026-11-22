import { useLocale } from "next-intl";
import styles from "./brand-wordmark.module.css";

export interface BrandWordmarkProps {
  alt: string;
  className?: string;
  compact?: boolean;
}

export function BrandWordmark({
  alt,
  className,
  compact = false,
}: BrandWordmarkProps) {
  const locale = useLocale() === "ar" ? "ar" : "en";
  return (
    <span
      role="img"
      aria-label={alt}
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      data-mahamm-brand=""
      data-compact={compact || undefined}
      className={[compact ? styles.compact : styles.lockup, className]
        .filter(Boolean)
        .join(" ")}
    >
      {!compact && (
        <>
          <span aria-hidden="true" className={styles.symbol} />
          <span aria-hidden="true" className={styles.wordform} />
        </>
      )}
    </span>
  );
}
