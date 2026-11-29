"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { DirectionalIcon } from "../../components/directional-icon";
import { Skeleton } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import type { TaskDetailDto } from "../../lib/task-detail";
import { useCapture } from "../capture/provider";
import { useTaskDetail, useTaskDetailWrite } from "./data";
import { DuplicateTaskDraft } from "./duplicate-task-draft";
import styles from "./task-detail-surface.module.css";
import { TaskDetailView } from "./task-detail-view";

export function TaskDetailSurface({
  actorId,
  taskId,
  overlay,
  initialData,
  blockIntent = false,
}: {
  actorId: string;
  taskId: string;
  overlay: boolean;
  initialData?: TaskDetailDto;
  blockIntent?: boolean;
}) {
  const router = useRouter();
  const t = useTranslations("TaskDetail");
  const ui = useTranslations("Ui");
  const errors = useTranslations("MyDay");
  const titleId = useId();
  const { online } = useCapture();
  const { run, pending } = useTaskDetailWrite(actorId, taskId);
  const query = useTaskDetail(actorId, taskId, initialData, !pending);
  const [copyOpen, setCopyOpen] = useState(false);
  const detail = query.data;
  function close() {
    if (overlay) router.back();
    else router.replace("/");
  }

  const content = (
    <article className={styles.content} aria-labelledby={titleId}>
      {!online && (
        <p className={styles.notice} role="status">
          {errors("offline")}
        </p>
      )}
      {query.isError && online && (
        <div className={styles.problem}>
          <p role="alert">{t("loadError")}</p>
          <Button
            disabled={pending}
            onClick={() => {
              void query.refetch();
            }}
          >
            {errors("retry")}
          </Button>
        </div>
      )}
      {detail ? (
        <TaskDetailView
          detail={detail}
          titleId={titleId}
          online={online}
          pending={pending}
          blockIntent={blockIntent}
          onPatch={async (patch) => {
            const result = await run({ kind: "PATCH", patch });
            return result === "wipLimit" ? "couldNotSave" : result;
          }}
          onAction={(input) => run({ kind: "ACTION", input })}
          onChecklist={async (input) => {
            const result = await run({ kind: "CHECKLIST", input });
            return result === "wipLimit" ? "couldNotSave" : result;
          }}
          onComment={async (input) => {
            const result = await run({ kind: "COMMENT", input });
            return result === "wipLimit" ? "couldNotSave" : result;
          }}
          onDelete={async () => {
            const result = await run({ kind: "DELETE" });
            if (!result) close();
            return result === "wipLimit" ? "couldNotSave" : result;
          }}
          onDuplicate={() => setCopyOpen(true)}
        />
      ) : (
        <>
          <h1 id={titleId} className={styles.heading}>
            {t("context")}
          </h1>
          {detail === null && <p role="alert">{errors("noAccess")}</p>}
          {query.isPending && online && (
            <div className={styles.skeleton}>
              <Skeleton kind="row" label={ui("loading")} />
              <div aria-hidden="true">
                <Skeleton kind="row" label={ui("loading")} />
              </div>
            </div>
          )}
        </>
      )}
      {detail && copyOpen && (
        <DuplicateTaskDraft
          detail={detail}
          online={online}
          onClose={() => setCopyOpen(false)}
        />
      )}
    </article>
  );

  if (!overlay)
    return (
      <div className={styles.page}>
        <Link className={styles.back} href="/">
          <DirectionalIcon name="arrow-left" size={18} />
          {t("back")}
        </Link>
        {content}
      </div>
    );

  return (
    <Sheet
      variant="detail"
      trigger={null}
      open
      title={detail ? <bdi dir="auto">{detail.task.title}</bdi> : t("context")}
      description={t("context")}
      closeLabel={t("back")}
      closeIcon={
        <>
          <span className={styles.phoneBack}>
            <DirectionalIcon name="arrow-left" size={18} />
            {t("back")}
          </span>
          <X className={styles.desktopClose} aria-hidden="true" size={20} />
        </>
      }
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      {content}
    </Sheet>
  );
}
