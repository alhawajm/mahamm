import { createHmac, timingSafeEqual } from "node:crypto";

const lifetimeMs = 60_000;
const ticketPattern = /^(\d{1,15})\.([\w-]{43})$/u;

export type AttachmentAsset = "download" | "thumbnail";

type Audience = {
  actorId: string;
  taskId: string;
  attachmentId: string;
  asset: AttachmentAsset;
};

function signature(secret: string, audience: Audience, expires: number) {
  return createHmac("sha256", secret)
    .update(
      JSON.stringify([
        "mahamm-attachment-asset-v1",
        audience.actorId,
        audience.taskId,
        audience.attachmentId,
        audience.asset,
        expires,
      ]),
    )
    .digest("base64url");
}

export function issueAttachmentTicket(
  secret: string,
  audience: Audience,
  now: Date,
) {
  const expires = now.getTime() + lifetimeMs;
  return `${expires}.${signature(secret, audience, expires)}`;
}

export function checkAttachmentTicket(
  secret: string,
  audience: Audience,
  ticket: string,
  now: Date,
) {
  const match = ticketPattern.exec(ticket);
  if (!match) return false;
  const expires = Number(match[1]);
  const instant = now.getTime();
  if (expires <= instant || expires > instant + lifetimeMs) return false;
  return timingSafeEqual(
    Buffer.from(match[2], "ascii"),
    Buffer.from(signature(secret, audience, expires), "ascii"),
  );
}

export function attachmentDisposition(fileName: string) {
  const fallback = fileName.replace(/[^ -~]|["\\]/gu, "_");
  const encoded = encodeURIComponent(fileName).replace(
    /[!'()*]/gu,
    (value) => `%${value.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
