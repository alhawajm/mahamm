"use client";

import { Ellipsis, FileText, Paperclip, X } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import * as DropdownMenu from "radix-ui/dropdown-menu";
import { useDirection } from "radix-ui/direction";
import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { Skeleton } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { useToast } from "../../components/ui/overlays";
import {
  attachmentByteLimit,
  type AttachmentFile,
} from "../../lib/attachments";
import {
  attachmentStatus,
  taskAttachmentPath,
  useDetailAttachments,
  type AttachmentUpload,
} from "./detail-attachment-data";
import styles from "./detail-attachments.module.css";
import detailStyles from "./task-detail-view.module.css";

type UploadDraft = AttachmentUpload & { failed?: boolean };

function formatSize(locale: string, size: number) {
  const unit =
    size >= 1024 ** 2 ? "megabyte" : size >= 1024 ? "kilobyte" : "byte";
  const divisor =
    unit === "megabyte" ? 1024 ** 2 : unit === "kilobyte" ? 1024 : 1;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: 1,
    numberingSystem: "latn",
  }).format(size / divisor);
}

function AttachmentPreview({ source }: { source?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span aria-hidden="true" className={styles.preview}>
      {source && !failed ? (
        <Image
          alt=""
          data-attachment-thumbnail=""
          unoptimized
          src={source}
          width={48}
          height={48}
          onError={() => setFailed(true)}
        />
      ) : (
        <FileText size={20} />
      )}
    </span>
  );
}

export function DetailAttachments({
  actorId,
  taskId,
  online,
  disabled,
}: {
  actorId: string;
  taskId: string;
  online: boolean;
  disabled: boolean;
}) {
  const t = useTranslations("TaskDetail.attachments");
  const locale = useLocale();
  const direction = useDirection();
  const toast = useToast();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [drafts, setDrafts] = useState<UploadDraft[]>([]);
  const [delayedLoading, setDelayedLoading] = useState(false);
  const { list, upload, remove, refresh } = useDetailAttachments(
    actorId,
    taskId,
    online,
  );
  const data = list.data;
  const canUpload = Boolean(data?.canAdd) && online && !disabled;

  useEffect(() => {
    if (!list.isLoading) return;
    const timer = window.setTimeout(() => setDelayedLoading(true), 150);
    return () => window.clearTimeout(timer);
  }, [list.isLoading]);

  function discard(id: string) {
    setDrafts((rows) => rows.filter((row) => row.id !== id));
  }

  async function addFiles(selected: readonly AttachmentUpload[]) {
    if (!canUpload || working.current) return;
    const valid = selected.filter(
      ({ file }) => file.size <= attachmentByteLimit,
    );
    if (valid.length !== selected.length)
      toast({ message: t("tooLarge"), tone: "error" });
    if (!valid.length) return;
    const selectedIds = new Set(valid.map(({ id }) => id));
    working.current = true;
    setBusy(true);
    setDrafts((rows) => [
      ...rows.filter(({ id }) => !selectedIds.has(id)),
      ...valid.map(({ id, file }) => ({ id, file })),
    ]);
    try {
      for (const item of valid) {
        try {
          if (!navigator.onLine) throw new Error();
          await upload.mutateAsync(item);
          discard(item.id);
        } catch (error) {
          const status = attachmentStatus(error);
          if ([401, 403, 404].includes(status)) {
            setDrafts((rows) => rows.filter(({ id }) => !selectedIds.has(id)));
            toast({
              message: t("couldNotUpload", { fileName: item.file.name }),
              tone: "error",
            });
            break;
          }
          if (status >= 500 || status === 0) {
            setDrafts((rows) =>
              rows.map((row) =>
                row.id === item.id ? { ...row, failed: true } : row,
              ),
            );
          } else discard(item.id);
          toast({
            message:
              status === 413
                ? t("tooLarge")
                : t("couldNotUpload", { fileName: item.file.name }),
            tone: "error",
          });
        }
      }
    } finally {
      working.current = false;
      setBusy(false);
      if (navigator.onLine) void refresh();
    }
  }

  function choose(files: FileList | null) {
    if (!files?.length || !canUpload || working.current) return;
    void addFiles(
      Array.from(files, (file) => ({ id: crypto.randomUUID(), file })),
    );
  }

  function dragOver(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    const available = canUpload && !working.current;
    event.dataTransfer.dropEffect = available ? "copy" : "none";
    setDragging(available);
  }

  async function removeFile(file: AttachmentFile) {
    if (!online || disabled || !file.canRemove || working.current) return;
    working.current = true;
    setBusy(true);
    try {
      await remove.mutateAsync(file);
      toast({ message: t("removed") });
    } catch {
      toast({ message: t("couldNotRemove"), tone: "error" });
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  if (data === null || (data && !data.canAdd && data.files.length === 0))
    return null;
  if (!data && !list.isError && (!list.isLoading || !delayedLoading))
    return null;

  return (
    <section className={detailStyles.section} aria-labelledby={`${id}-heading`}>
      <div className={detailStyles.sectionHeading}>
        <h2 ref={heading} id={`${id}-heading`} tabIndex={-1}>
          {t("title")}
        </h2>
      </div>
      {data?.canAdd && (
        <div
          className={styles.dropZone}
          data-attachment-drop-zone=""
          data-dragging={(dragging && canUpload && !busy) || undefined}
          onDragOver={dragOver}
          onDragLeave={(event) => {
            if (
              !(event.relatedTarget instanceof Node) ||
              !event.currentTarget.contains(event.relatedTarget)
            )
              setDragging(false);
          }}
          onDrop={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            setDragging(false);
            choose(event.dataTransfer.files);
          }}
        >
          <input
            ref={input}
            type="file"
            hidden
            multiple
            onChange={(event) => {
              choose(event.currentTarget.files);
              event.currentTarget.value = "";
            }}
          />
          <Button
            ref={add}
            aria-disabled={!canUpload || busy || undefined}
            aria-describedby={`${id}-limit`}
            onClick={() => {
              if (canUpload && !working.current) input.current?.click();
            }}
          >
            <Paperclip size={18} aria-hidden="true" />
            {t("add")}
          </Button>
          <div className={styles.hints}>
            <span className={styles.dropHint}>{t("drop")}</span>
            <span id={`${id}-limit`}>{t("limit")}</span>
          </div>
        </div>
      )}
      {!online && (
        <p className={styles.notice} role="status">
          {t("offline")}
        </p>
      )}
      {list.isError && online && (
        <div className={styles.problem}>
          <p role="alert">{t("couldNotLoad")}</p>
          <Button
            variant="ghost"
            disabled={list.isFetching}
            onClick={() => void list.refetch()}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {!data && list.isLoading && delayedLoading && (
        <Skeleton kind="row" label={t("loading")} />
      )}
      {(Boolean(data?.files.length) || drafts.length > 0) && (
        <ul className={styles.files}>
          {drafts.map((draft) => (
            <li className={styles.file} key={draft.id}>
              <div className={styles.fileTarget}>
                <AttachmentPreview />
                <span className={styles.fileLabel}>
                  <bdi dir="auto">{draft.file.name}</bdi>
                  <span className={styles.fileMeta} role="status">
                    {t(draft.failed ? "notUploaded" : "uploading")}
                  </span>
                </span>
              </div>
              {draft.failed && (
                <div className={styles.fileActions}>
                  <Button
                    variant="ghost"
                    disabled={!canUpload || busy}
                    onClick={() => {
                      (add.current ?? heading.current)?.focus();
                      void addFiles([draft]);
                    }}
                  >
                    {t("retry")}
                  </Button>
                  <Button
                    aria-label={t("dismissUpload", {
                      fileName: draft.file.name,
                    })}
                    className={detailStyles.icon}
                    variant="ghost"
                    onClick={() => {
                      (add.current ?? heading.current)?.focus();
                      discard(draft.id);
                    }}
                  >
                    <X size={18} aria-hidden="true" />
                  </Button>
                </div>
              )}
            </li>
          ))}
          {data?.files.map((file) => {
            const path = taskAttachmentPath(taskId, file.id);
            const label = (
              <>
                <AttachmentPreview
                  key={online ? path : "offline"}
                  source={
                    file.hasThumbnail && online
                      ? `${path}/thumbnail`
                      : undefined
                  }
                />
                <span className={styles.fileLabel}>
                  <bdi dir="auto">{file.fileName}</bdi>
                  <span className={styles.fileMeta}>
                    {formatSize(locale, file.size)}
                  </span>
                </span>
              </>
            );
            return (
              <li className={styles.file} key={file.id}>
                {online ? (
                  <a
                    className={styles.fileTarget}
                    href={`${path}/download`}
                    aria-label={t("download", { fileName: file.fileName })}
                  >
                    {label}
                  </a>
                ) : (
                  <div className={styles.fileTarget}>{label}</div>
                )}
                {file.canRemove && online && (
                  <DropdownMenu.Root dir={direction}>
                    <DropdownMenu.Trigger asChild>
                      <Button
                        aria-label={t("more", { fileName: file.fileName })}
                        className={detailStyles.icon}
                        variant="ghost"
                        disabled={disabled || busy}
                      >
                        <Ellipsis size={18} aria-hidden="true" />
                      </Button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content
                        className={detailStyles.menu}
                        align="end"
                        sideOffset={4}
                      >
                        <DropdownMenu.Item
                          className={detailStyles.menuItem}
                          data-danger="true"
                          onSelect={() => {
                            requestAnimationFrame(() => {
                              (add.current ?? heading.current)?.focus();
                              void removeFile(file);
                            });
                          }}
                        >
                          {t("remove")}
                        </DropdownMenu.Item>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
