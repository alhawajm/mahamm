import { createHash } from "node:crypto";
import ar from "../../../messages/ar.json" with { type: "json" };
import en from "../../../messages/en.json" with { type: "json" };
import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  pushSubscriptionSchema,
  type WebPushDevice,
} from "../../lib/push-subscription";
import { can, type Actor } from "../auth/permissions";
import {
  isWebPushPublicPoint,
  type WebPushResult,
  type WebPushTransport,
} from "../notify/web-push";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

export type StoredWebPushDevice = WebPushDevice & {
  id: string;
  userId: string;
};

const deviceFields = {
  id: true,
  userId: true,
  endpoint: true,
  p256dh: true,
  auth: true,
} as const;
const testInterval = 30_000;

async function pushActor(
  transaction: Prisma.TransactionClient,
  actor: Actor | null,
) {
  const current = await taskActor(transaction, actor);
  if (!can(current, "preferences.update", { userId: current.id }))
    throw new TaskError("FORBIDDEN");
  return current;
}

export async function getPushSubscriptionConfig(
  database: TaskDatabase,
  actor: Actor | null,
  publicKey: string | null,
  fingerprint?: string,
) {
  return taskTransaction(database, async (transaction) => {
    const current = await pushActor(transaction, actor);
    if (!fingerprint) return { publicKey };
    const devices = await transaction.pushSubscription.findMany({
      where: { userId: current.id },
      select: { endpoint: true },
    });
    const registered = devices.some(
      ({ endpoint }) =>
        createHash("sha256").update(endpoint).digest("hex") === fingerprint,
    );
    return { publicKey, registered };
  });
}

export async function savePushSubscription(
  database: TaskDatabase,
  actor: Actor | null,
  input: unknown,
  clock: Clock,
) {
  const parsed = pushSubscriptionSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const now = taskInstant(clock);
  const { endpoint, keys, expirationTime } = parsed.data;
  if (
    !isWebPushPublicPoint(keys.p256dh) ||
    (expirationTime != null && expirationTime <= now.getTime())
  )
    throw new TaskError("INVALID_INPUT");

  await taskTransaction(database, async (transaction) => {
    const current = await pushActor(transaction, actor);
    const { count } = await transaction.pushSubscription.updateMany({
      where: { userId: current.id, endpoint },
      data: keys,
    });
    if (count) return;
    const added = await transaction.pushSubscription.createMany({
      data: { userId: current.id, endpoint, ...keys, createdAt: now },
      skipDuplicates: true,
    });
    if (!added.count) throw new TaskError("CONFLICT");
  });
}

export async function removePushSubscription(
  database: TaskDatabase,
  actor: Actor | null,
  endpoint: string,
) {
  await taskTransaction(database, async (transaction) => {
    const current = await pushActor(transaction, actor);
    await transaction.pushSubscription.deleteMany({
      where: { userId: current.id, endpoint },
    });
  });
}

export async function recordPushDeviceResult(
  database: Pick<Prisma.TransactionClient, "pushSubscription">,
  { id, userId, endpoint, p256dh, auth }: StoredWebPushDevice,
  outcome: WebPushResult,
  now: Date,
): Promise<void> {
  const device = { id, userId, endpoint, p256dh, auth };
  if (outcome === "gone")
    await database.pushSubscription.deleteMany({ where: device });
  if (outcome === "accepted")
    await database.pushSubscription.updateMany({
      where: {
        ...device,
        OR: [{ lastSuccessAt: null }, { lastSuccessAt: { lt: now } }],
      },
      data: { lastSuccessAt: now },
    });
}

export async function sendTestPush(
  database: TaskDatabase,
  actor: Actor | null,
  endpoint: string,
  clock: Clock,
  transport: WebPushTransport,
): Promise<WebPushResult | "throttled"> {
  const now = taskInstant(clock);
  const bucket = Math.floor(now.getTime() / testInterval);
  const cutoff = new Date(now.getTime() - testInterval);
  const claim = await taskTransaction(database, async (transaction) => {
    const current = await pushActor(transaction, actor);
    const device = await transaction.pushSubscription.findFirst({
      where: { userId: current.id, endpoint },
      select: deviceFields,
    });
    if (!device) throw new TaskError("NOT_FOUND");
    const key = `pushTest:${current.id}`;
    const runKey = `${key}:${bucket}`;
    const recent = await transaction.jobRun.findFirst({
      where: {
        runKey: { in: [`${key}:${bucket - 1}`, runKey] },
        startedAt: { gt: cutoff },
      },
      select: { id: true },
    });
    if (recent) return null;
    const { count } = await transaction.jobRun.createMany({
      data: { job: "pushTest", runKey, startedAt: now },
      skipDuplicates: true,
    });
    if (!count) return null;
    const account = await transaction.user.findUniqueOrThrow({
      where: { id: current.id },
      select: { locale: true },
    });
    return { device, runKey, lang: account.locale };
  });
  if (!claim) return "throttled";

  const messages = (claim.lang === "ar" ? ar : en).PushDelivery;
  const payload = JSON.stringify({
    title: messages.testTitle,
    body: messages.testBody,
    lang: claim.lang,
    recipientId: claim.device.userId,
    href: "/settings",
  });
  let outcome: WebPushResult;
  try {
    outcome = await transport(claim.device, payload);
  } catch {
    outcome = "failed";
  }
  await taskTransaction(database, async (transaction) => {
    await recordPushDeviceResult(transaction, claim.device, outcome, now);
    await transaction.jobRun.update({
      where: { runKey: claim.runKey },
      // An on-demand test is complete even when the provider refuses that device.
      data: { ok: true, finishedAt: now, details: { state: outcome } },
    });
  });
  return outcome;
}
