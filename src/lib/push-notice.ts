const pushEvents = [
  "REQUEST_RECEIVED",
  "REQUEST_ANSWERED",
  "VERBAL_REQUEST_RECEIPT",
  "BLOCKED",
  "REVIEW_REQUESTED",
  "REVIEW_RESULT",
  "MENTIONED",
  "REQUEST_NO_RESPONSE",
  "OVERDUE_REQUESTER",
] as const;
type PushEvent = (typeof pushEvents)[number];
const pushEventTypes: ReadonlySet<string> = new Set(pushEvents);

export function isTaskPushEvent(type: string): type is PushEvent {
  return pushEventTypes.has(type);
}

export function supportsTaskPush(type: string): boolean {
  return type === "DUE_SOON" || type === "STALE_NUDGE" || isTaskPushEvent(type);
}

export type PushNoticePayload = {
  title: string;
  body: string;
  lang: "en" | "ar";
  recipientId: string;
  href: string;
  tag?: string;
  actions?: ReadonlyArray<{
    action: "STILL_ON_IT" | "DONE" | "BLOCK";
    title: string;
    token?: string;
  }>;
};
