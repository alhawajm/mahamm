import sharp from "sharp";
import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { taskIdentifierSchema } from "../../lib/tasks";
import { can, type Actor } from "../auth/permissions";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const photoSize = 48;
const maxPhotoBytes = 128 * 1024;
const cacheLifetimeMs = 24 * 60 * 60 * 1000;
const photoUrl = "https://graph.microsoft.com/v1.0/me/photos/48x48/$value";

/** Bound the actual transfer even when the response omits Content-Length. */
async function readPhotoBytes(response: Response): Promise<Uint8Array | null> {
  const { body } = response;
  if (!body) return null;
  const declared = response.headers.get("content-length");
  if (
    declared !== null &&
    (!/^\d+$/u.test(declared) || Number(declared) > maxPhotoBytes)
  ) {
    await body.cancel().catch(() => undefined);
    return null;
  }

  const reader = body.getReader();
  const bytes = new Uint8Array(maxPhotoBytes);
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > maxPhotoBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    return bytes.subarray(0, offset);
  } finally {
    reader.releaseLock();
  }
}

/** Undefined keeps the last good cache entry. Null records a missing photo. */
async function fetchMicrosoftPhoto(
  accessToken: string,
  fetcher: typeof fetch,
): Promise<Uint8Array<ArrayBuffer> | null | undefined> {
  try {
    const response = await fetcher(photoUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(2_500),
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      return response.status === 404 ? null : undefined;
    }
    const bytes = await readPhotoBytes(response);
    if (!bytes?.byteLength) return undefined;
    const image = sharp(bytes, {
      failOn: "warning",
      limitInputPixels: 1_000_000,
      pages: 1,
    });
    const { format } = await image.metadata();
    if (format !== "jpeg" && format !== "png" && format !== "webp")
      return undefined;

    const photo = await image
      .autoOrient()
      .resize(photoSize, photoSize, { fit: "cover" })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 82 })
      .timeout({ seconds: 1 })
      .toBuffer();
    return new Uint8Array(photo);
  } catch {
    return undefined;
  }
}

function activeMicrosoftProfile(
  transaction: Prisma.TransactionClient,
  userId: string,
) {
  return transaction.user.findFirst({
    where: { id: userId, active: true, microsoftOid: { not: null } },
    select: {
      microsoftOid: true,
      profilePhoto: { select: { checkedAt: true } },
    },
  });
}

/** Call with the delegated token from the same verified Microsoft sign-in. */
export async function refreshMicrosoftProfilePhoto(
  database: TaskDatabase,
  userId: string,
  accessToken: string,
  clock: Clock,
  fetcher = fetch,
): Promise<void> {
  if (!accessToken.trim()) return;
  const now = taskInstant(clock);
  const staleAt = now.getTime() - cacheLifetimeMs;
  const current = await taskTransaction(database, (transaction) =>
    activeMicrosoftProfile(transaction, userId),
  );
  if (
    !current ||
    (current.profilePhoto && current.profilePhoto.checkedAt.getTime() > staleAt)
  )
    return;

  const photo = await fetchMicrosoftPhoto(accessToken, fetcher);
  if (photo === undefined) return;

  // Recheck after network I/O so a deactivation or another refresh wins.
  await taskTransaction(database, async (transaction) => {
    const eligible = await activeMicrosoftProfile(transaction, userId);
    if (
      !eligible ||
      eligible.microsoftOid !== current.microsoftOid ||
      (eligible.profilePhoto &&
        eligible.profilePhoto.checkedAt.getTime() > staleAt)
    )
      return;
    await transaction.userProfilePhoto.upsert({
      where: { userId },
      create: { userId, photo, checkedAt: now },
      update: { photo, checkedAt: now },
    });
  });
}

export function getProfilePhoto(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  userId: string,
): Promise<Uint8Array | null> {
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    if (!can(current, "team.read")) throw new TaskError("FORBIDDEN");
    const id = taskIdentifierSchema.safeParse(userId);
    if (!id.success || id.data !== userId) return null;
    const cached = await transaction.userProfilePhoto.findUnique({
      where: {
        userId: id.data,
        user: { is: { active: true, microsoftOid: { not: null } } },
      },
      select: { photo: true },
    });
    return cached?.photo ?? null;
  });
}
