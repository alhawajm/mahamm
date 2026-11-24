"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Skeleton } from "../../components/ui/content";
import { Sheet } from "../../components/ui/overlays";

export function LoadingSheet({
  title,
  label,
  onClose,
}: {
  title: ReactNode;
  label: string;
  onClose(): void;
}) {
  const t = useTranslations("Shell");
  return (
    <Sheet
      open
      trigger={null}
      title={title}
      description={label}
      closeLabel={t("close")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <Skeleton kind="row" label={label} />
    </Sheet>
  );
}
