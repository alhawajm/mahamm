import { createHash, randomUUID } from "node:crypto";
import type { Attachment, Prisma, Task } from "../../generated/prisma/client";
import {
  attachmentByteLimit,
  attachmentUploadMetadataSchema,
  type AttachmentFile,
  type AttachmentList,
} from "../../lib/attachments";
import type { Clock } from "../../lib/clock";
import { taskIdentifierSchema } from "../../lib/tasks";
import type { AttachmentStorage } from "../attachments/storage";
import { makeAttachmentThumbnail } from "../attachments/thumbnail";
import { can, type Actor } from "../auth/permissions";
import {
  TaskError,
  appendTaskActivity,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskDatabase,
} from "./task-transaction";

const keyPrefix = "mahamm/attachments/v1/";
const keyPattern =
  /^mahamm\/attachments\/v1\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const thumbnailSuffix = ".thumb.jpg";
const thumbnailMime = "image/jpeg";
const provisionalLifetime = 10 * 60_000;
const maximumPutDuration = 60_000;
const cleanupLease = 5 * 60_000;
const cleanupLimit = 8;

type RequestActor = Pick<Actor, "id"> | null | undefined;
type Upload = {
  bytes: Uint8Array;
  fileName: string;
  declaredMime: string;
  uploadId: string;
};

async function visibleAttachmentTask(
  transaction: Prisma.TransactionClient,
  actor: RequestActor,
  taskId: string,
) {
  const current = await taskActor(transaction, actor);
  const task = await visibleTask(transaction, current, taskId);
  if (task.acceptance !== "ACCEPTED") throw new TaskError("NOT_FOUND");
  return { current, task };
}

function fileDto(
  attachment: Attachment,
  actor: Actor,
  task: Task,
): AttachmentFile {
  const { id, fileName, mime, size, hasThumbnail, uploaderId } = attachment;
  return {
    id,
    fileName,
    mime,
    size,
    hasThumbnail,
    canRemove: can(actor, "attachment.remove", { ...task, uploaderId }),
  };
}

async function readableAttachment(
  transaction: Prisma.TransactionClient,
  taskId: string,
  attachmentId: string,
) {
  if (!taskIdentifierSchema.safeParse(attachmentId).success)
    throw new TaskError("INVALID_INPUT");
  const attachment = await transaction.attachment.findUnique({
    where: { id: attachmentId, taskId },
  });
  if (!attachment || !keyPattern.test(attachment.storageKey))
    throw new TaskError("NOT_FOUND");
  return attachment;
}

export function listAttachments(
  database: TaskDatabase,
  actor: RequestActor,
  taskId: string,
): Promise<AttachmentList> {
  return taskTransaction(database, async (transaction) => {
    const { current, task } = await visibleAttachmentTask(
      transaction,
      actor,
      taskId,
    );
    const attachments = await transaction.attachment.findMany({
      where: { taskId: task.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return {
      canAdd: can(current, "attachment.add", task),
      files: attachments
        .filter(({ storageKey }) => keyPattern.test(storageKey))
        .map((attachment) => fileDto(attachment, current, task)),
    };
  });
}

export function prepareAttachmentUpload(
  database: TaskDatabase,
  actor: RequestActor,
  taskId: string,
): Promise<void> {
  return taskTransaction(database, async (transaction) => {
    const { current, task } = await visibleAttachmentTask(
      transaction,
      actor,
      taskId,
    );
    if (!can(current, "attachment.add", task)) throw new TaskError("FORBIDDEN");
  });
}

async function replayUpload(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  uploadId: string,
  fingerprint: string,
) {
  const receipt = await transaction.attachmentUploadReceipt.findUnique({
    where: {
      actorId_taskId_uploadId: {
        actorId: current.id,
        taskId: task.id,
        uploadId,
      },
    },
  });
  if (!receipt) return null;
  if (receipt.fingerprint !== fingerprint) throw new TaskError("CONFLICT");
  const attachment = await readableAttachment(
    transaction,
    task.id,
    receipt.attachmentId,
  );
  return fileDto(attachment, current, task);
}

async function noteAttachmentChange(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  now: Date,
) {
  await transaction.task.update({
    where: { id: task.id },
    data: { updatedAt: now, lastActivityAt: now },
  });
  await appendTaskActivity(transaction, actor, task, now, [
    { type: "UPDATED", data: { fields: ["attachments"] } },
  ]);
}

export async function uploadAttachment(
  database: TaskDatabase,
  actor: RequestActor,
  taskId: string,
  input: Upload,
  storage: AttachmentStorage,
  clock: Clock,
): Promise<AttachmentFile> {
  const { bytes, ...metadata } = input;
  const parsed = attachmentUploadMetadataSchema.safeParse(metadata);
  if (!parsed.success || bytes.length > attachmentByteLimit)
    throw new TaskError("INVALID_INPUT");
  const { fileName, declaredMime: mime, uploadId } = parsed.data;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([fileName, mime, bytes.length]))
    .update(bytes)
    .digest("hex");
  // Separate per-attempt keys prevent a losing concurrent upload from touching the winner.
  const storageKey = `${keyPrefix}${randomUUID()}`;
  const notBefore = new Date(
    taskInstant(clock).getTime() + provisionalLifetime,
  );
  const existing = await taskTransaction(database, async (transaction) => {
    const { current, task } = await visibleAttachmentTask(
      transaction,
      actor,
      taskId,
    );
    if (!can(current, "attachment.add", task)) throw new TaskError("FORBIDDEN");
    const prior = await replayUpload(
      transaction,
      current,
      task,
      uploadId,
      fingerprint,
    );
    if (!prior)
      await transaction.attachmentCleanup.create({
        data: { storageKey, notBefore },
      });
    return prior;
  });
  if (existing) return existing;

  let thumbnail: Uint8Array | null;
  try {
    thumbnail = await makeAttachmentThumbnail(bytes);
    // Allow the provider to finish or time out before cleanup can claim this key.
    function checkPutWindow() {
      if (
        taskInstant(clock).getTime() + maximumPutDuration >=
        notBefore.getTime()
      )
        throw new TaskError("UNAVAILABLE");
    }
    checkPutWindow();
    await storage.put(storageKey, bytes, "application/octet-stream");
    if (thumbnail) {
      checkPutWindow();
      await storage.put(
        `${storageKey}${thumbnailSuffix}`,
        thumbnail,
        thumbnailMime,
      );
    }
  } catch {
    // The provisional record also covers an ambiguous bucket response or a process crash.
    throw new TaskError("UNAVAILABLE");
  }

  const attachmentId = randomUUID();
  return taskTransaction(database, async (transaction) => {
    const { current, task } = await visibleAttachmentTask(
      transaction,
      actor,
      taskId,
    );
    if (!can(current, "attachment.add", task)) throw new TaskError("FORBIDDEN");
    const prior = await replayUpload(
      transaction,
      current,
      task,
      uploadId,
      fingerprint,
    );
    if (prior) return prior;
    const claim = await transaction.attachmentUploadReceipt.createMany({
      data: {
        actorId: current.id,
        taskId: task.id,
        uploadId,
        attachmentId,
        fingerprint,
      },
      skipDuplicates: true,
    });
    if (!claim.count) throw new TaskError("CONFLICT");

    const now = taskInstant(clock);
    const provisional = await transaction.attachmentCleanup.deleteMany({
      where: { storageKey, claimedAt: null, notBefore: { gt: now } },
    });
    if (!provisional.count) throw new TaskError("UNAVAILABLE");
    const attachment = await transaction.attachment.create({
      data: {
        id: attachmentId,
        taskId: task.id,
        uploaderId: current.id,
        fileName,
        mime,
        size: bytes.length,
        storageKey,
        hasThumbnail: Boolean(thumbnail),
        createdAt: now,
      },
    });
    await noteAttachmentChange(transaction, current, task, now);
    return fileDto(attachment, current, task);
  });
}

export function deleteAttachment(
  database: TaskDatabase,
  actor: RequestActor,
  taskId: string,
  attachmentId: string,
  clock: Clock,
): Promise<void> {
  return taskTransaction(database, async (transaction) => {
    const { current, task } = await visibleAttachmentTask(
      transaction,
      actor,
      taskId,
    );
    const attachment = await readableAttachment(
      transaction,
      task.id,
      attachmentId,
    );
    if (
      !can(current, "attachment.remove", {
        ...task,
        uploaderId: attachment.uploaderId,
      })
    )
      throw new TaskError("FORBIDDEN");
    await transaction.attachment.delete({ where: { id: attachment.id } });
    await noteAttachmentChange(transaction, current, task, taskInstant(clock));
  });
}

export function readAttachmentAsset(
  database: TaskDatabase,
  actor: RequestActor,
  taskId: string,
  attachmentId: string,
  variant: "original" | "thumbnail",
): Promise<{
  storageKey: string;
  fileName: string;
  mime: string;
  size: number | null;
}> {
  return taskTransaction(database, async (transaction) => {
    const { task } = await visibleAttachmentTask(transaction, actor, taskId);
    const { storageKey, fileName, size, hasThumbnail } =
      await readableAttachment(transaction, task.id, attachmentId);
    if (variant === "original")
      return { storageKey, fileName, mime: "application/octet-stream", size };
    if (!hasThumbnail) throw new TaskError("NOT_FOUND");
    return {
      storageKey: `${storageKey}${thumbnailSuffix}`,
      fileName,
      mime: thumbnailMime,
      size: null,
    };
  });
}

export async function cleanupAttachmentObjects(
  database: TaskDatabase,
  storage: AttachmentStorage,
  clock: Clock,
): Promise<{ removed: number; failed: number }> {
  const now = taskInstant(clock);
  const eligibility = {
    notBefore: { lte: now },
    OR: [
      { claimedAt: null },
      { claimedAt: { lte: new Date(now.getTime() - cleanupLease) } },
    ],
  } satisfies Prisma.AttachmentCleanupWhereInput;
  const candidates = await taskTransaction(database, (transaction) =>
    transaction.attachmentCleanup.findMany({
      where: eligibility,
      orderBy: [{ notBefore: "asc" }, { storageKey: "asc" }],
      select: { storageKey: true },
      take: cleanupLimit,
    }),
  );
  const outcomes = await Promise.allSettled(
    candidates.map(async ({ storageKey }) => {
      const claimed = await taskTransaction(database, async (transaction) => {
        const claim = await transaction.attachmentCleanup.updateMany({
          where: { storageKey, ...eligibility },
          data: { claimedAt: now },
        });
        if (!claim.count) return false;
        const live = await transaction.attachment.findFirst({
          where: { storageKey },
          select: { id: true },
        });
        if (!live && keyPattern.test(storageKey)) return true;
        await transaction.attachmentCleanup.deleteMany({
          where: { storageKey, claimedAt: now },
        });
        return false;
      });
      if (!claimed) return false;

      const removed = await Promise.allSettled([
        storage.remove(storageKey),
        storage.remove(`${storageKey}${thumbnailSuffix}`),
      ]);
      if (removed.some(({ status }) => status === "rejected"))
        throw new TaskError("UNAVAILABLE");
      await taskTransaction(database, (transaction) =>
        transaction.attachmentCleanup.deleteMany({
          where: { storageKey, claimedAt: now },
        }),
      );
      return true;
    }),
  );
  return {
    removed: outcomes.filter(
      (result) => result.status === "fulfilled" && result.value,
    ).length,
    failed: outcomes.filter(({ status }) => status === "rejected").length,
  };
}
