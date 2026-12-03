import { createTranslator } from "next-intl";
import ar from "../../../messages/ar.json" with { type: "json" };
import en from "../../../messages/en.json" with { type: "json" };
import type { Prisma, Task } from "../../generated/prisma/client";
import { fixedClock } from "../../lib/clock";
import { eventRequestBatchHref } from "../../lib/notification-summary";
import { isTaskPushEvent, type PushNoticePayload } from "../../lib/push-notice";
import { BUSINESS_TZ } from "../../lib/time";
import {
  canSendHeldPush,
  readPushNotice,
  type HeldPushTransport,
} from "../jobs/held-push";
import { recordPushDeviceResult } from "../services/push-subscriptions";
import type { TaskDatabase } from "../services/task-transaction";
import { issuePushActionToken } from "./push-action-token";
import type { WebPushTransport } from "./web-push";

const burstSize = 5;
const hour = 60 * 60 * 1000;
const messages = { en, ar };

/** Count claimed shared sends, including ambiguous provider outcomes, within the last hour. */
async function claimPushSlot(
  transaction: Prisma.TransactionClient,
  notificationId: string,
  userId: string,
  now: Date,
) {
  const recent = await transaction.jobRun.count({
    where: {
      job: "pushRate",
      startedAt: { gt: new Date(now.getTime() - hour) },
      details: { path: ["userId"], equals: userId },
    },
  });
  if (recent > burstSize) return "suppressed";
  await transaction.jobRun.create({
    data: {
      job: "pushRate",
      runKey: `pushRate:${notificationId}`,
      startedAt: now,
      finishedAt: now,
      ok: true,
      details: { userId },
    },
  });
  return recent === burstSize ? "summary" : "regular";
}

function targetForNotice(type: string, task: Pick<Task, "id" | "acceptance">) {
  const id = encodeURIComponent(task.id);
  if (task.acceptance !== "ACCEPTED" || type === "REQUEST_NO_RESPONSE") {
    const tab = type === "REQUEST_RECEIVED" ? "received" : "sent";
    return `/inbox?tab=${tab}&task=${id}`;
  }
  return `/tasks/${id}`;
}

type RecipientNotice = NonNullable<Awaited<ReturnType<typeof readPushNotice>>>;
type TaskNotice = RecipientNotice & {
  task: NonNullable<RecipientNotice["task"]>;
};

function compactPushText(value: string, limit: number): string {
  return value
    .replace(/[\s\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ")
    .trim()
    .slice(0, limit);
}

async function verbalReceiptBody(
  transaction: Prisma.TransactionClient,
  notificationId: string,
  { task, user }: TaskNotice,
): Promise<string> {
  const shared = await transaction.task.findUnique({
    where: {
      id: task.id,
      isPrivate: false,
      acceptance: "ACCEPTED",
      requesterId: user.id,
    },
    select: {
      title: true,
      dueDate: true,
      notifications: {
        where: { id: notificationId, userId: user.id },
        select: {
          actor: { select: { active: true, nameEn: true, nameAr: true } },
        },
      },
    },
  });
  const actor = shared?.notifications[0]?.actor;
  if (!actor?.active || !shared?.dueDate) return "";
  const { locale } = user;
  const name = compactPushText(
    locale === "ar" ? actor.nameAr || actor.nameEn : actor.nameEn,
    60,
  );
  const title = compactPushText(shared.title, 140);
  if (!name || !title) return "";

  const date = new Intl.DateTimeFormat(locale === "ar" ? "ar-BH" : "en-GB", {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: BUSINESS_TZ,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(shared.dueDate);
  const t = createTranslator({ locale, messages: messages[locale] });
  // Isolate mixed-direction names and titles after removing user-supplied controls.
  return t("PushDelivery.verbalReceiptBody", {
    name: `\u2068${name}\u2069`,
    task: `\u2068${title}\u2069`,
    date,
  });
}

async function sharedTaskBody(
  transaction: Prisma.TransactionClient,
  notificationId: string,
  notice: TaskNotice,
): Promise<string> {
  if (notice.type === "VERBAL_REQUEST_RECEIPT")
    return verbalReceiptBody(transaction, notificationId, notice);
  const shared = await transaction.task.findUnique({
    where: { id: notice.task.id, isPrivate: false },
    select: { title: true },
  });
  return compactPushText(shared?.title ?? "", 140);
}

function eventRequestBatchPayload(
  notificationId: string,
  { id, locale }: RecipientNotice["user"],
): PushNoticePayload {
  const t = createTranslator({ locale, messages: messages[locale] });
  return {
    title: t("PushDelivery.testTitle"),
    body: t("Notifications.eventRequestBatch"),
    lang: locale,
    recipientId: id,
    href: eventRequestBatchHref,
    tag: `notice-${notificationId}`,
  };
}

function taskPayload(
  notificationId: string,
  notice: TaskNotice,
  sharedBody: string,
  includeActions: boolean,
): PushNoticePayload {
  const { user, task, type } = notice;
  const lang = user.locale;
  const t = createTranslator({
    locale: lang,
    messages: messages[lang],
    namespace: "PushDelivery",
  });
  const isStale = type === "STALE_NUDGE";
  const title = task.isPrivate
    ? t("testTitle")
    : isStale
      ? t("staleUpdate")
      : type === "DUE_SOON"
        ? t("dueSoon")
        : isTaskPushEvent(type)
          ? t(`events.${type}`)
          : t("sharedUpdate");
  const body = task.isPrivate
    ? t("privateUpdate")
    : sharedBody || t("sharedUpdate");
  const payload: PushNoticePayload = {
    title,
    body,
    lang,
    recipientId: user.id,
    href: targetForNotice(type, task),
    tag: `notice-${notificationId}`,
  };
  if (isStale && includeActions) {
    payload.actions = [
      { action: "STILL_ON_IT", title: t("stillOnIt") },
      { action: "DONE", title: t("done") },
      { action: "BLOCK", title: t("blocked") },
    ];
  }
  return payload;
}

export function createTaskPushDelivery(
  database: TaskDatabase & Pick<Prisma.TransactionClient, "pushSubscription">,
  send: WebPushTransport,
  now: Date,
  actionSecret: string | null,
): HeldPushTransport {
  return async ({ notificationId, userId }) => {
    const delivery = await database.$transaction(
      async (transaction) => {
        // Refresh the rolling window after acquiring the account's lock.
        // Only database work holds the lock. Sending happens after commit.
        await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mahamm:push:${userId}`}, 0))`;
        const notice = await readPushNotice(transaction, notificationId);
        if (
          !notice ||
          notice.user.id !== userId ||
          !(await canSendHeldPush(transaction, notificationId, notice, now))
        )
          return null;
        const devices = await transaction.pushSubscription.findMany({
          where: { userId, createdAt: { lte: notice.createdAt } },
          select: {
            id: true,
            userId: true,
            endpoint: true,
            p256dh: true,
            auth: true,
          },
        });
        if (!devices.length) return null;
        const { user, task } = notice;
        const slot = task?.isPrivate
          ? "regular"
          : await claimPushSlot(transaction, notificationId, userId, now);
        if (slot === "suppressed") return null;
        if (slot === "summary") {
          const t = createTranslator({
            locale: user.locale,
            messages: messages[user.locale],
            namespace: "PushDelivery",
          });
          return {
            devices,
            taskClaims: null,
            payload: {
              lang: user.locale,
              recipientId: user.id,
              title: t("testTitle"),
              body: t("multipleUpdates", { count: burstSize + 1 }),
              href: "/",
              tag: "shared-updates",
            } satisfies PushNoticePayload,
          };
        }
        if (!task)
          return {
            devices,
            taskClaims: null,
            payload: eventRequestBatchPayload(notificationId, user),
          };
        const taskNotice = { ...notice, task };
        const body = task.isPrivate
          ? ""
          : await sharedTaskBody(transaction, notificationId, taskNotice);
        return {
          devices,
          taskClaims: {
            taskId: task.id,
            lastActivityAt: task.lastActivityAt.toISOString(),
          },
          payload: taskPayload(
            notificationId,
            taskNotice,
            body,
            actionSecret !== null,
          ),
        };
      },
      { isolationLevel: "ReadCommitted" },
    );
    if (!delivery) return "retired";
    const { payload, taskClaims } = delivery;
    const clock = fixedClock(now);
    const outcomes = await Promise.all(
      delivery.devices.map(async (device) => {
        const actions =
          actionSecret && taskClaims
            ? payload.actions?.map((item) => {
                if (item.action === "BLOCK") return item;
                const token = issuePushActionToken(
                  {
                    ...taskClaims,
                    userId,
                    notificationId,
                    deviceId: device.id,
                    action: item.action,
                  },
                  actionSecret,
                  clock,
                );
                return { ...item, token };
              })
            : undefined;
        const outcome = await send(
          device,
          JSON.stringify({ ...payload, actions }),
        );
        await recordPushDeviceResult(database, device, outcome, now);
        return outcome;
      }),
    );
    if (outcomes.includes("accepted")) return "delivered";
    if (outcomes.includes("failed")) throw new Error("Phone delivery failed.");
    return "retired";
  };
}
