import { createECDH, ECDH } from "node:crypto";
import { generateRequestDetails } from "web-push";
import { z } from "zod";
import {
  pushDeviceSchema,
  pushPublicKeySchema,
  type WebPushDevice,
} from "../../lib/push-subscription";

export type { WebPushDevice } from "../../lib/push-subscription";

export type WebPushConfig = {
  publicKey: string;
  privateKey: string;
  subject: string;
};
export type WebPushResult = "accepted" | "gone" | "failed";
export type WebPushTransport = (
  device: WebPushDevice,
  payload: string,
) => Promise<WebPushResult>;

const curve = "prime256v1";
const privateKeyFormat = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u;
const maxPayloadBytes = 4096 - 103;

function isVapidSubject(subject: string): boolean {
  if (subject.startsWith("mailto:"))
    return z.email().safeParse(subject.slice(7)).success;
  const url = URL.parse(subject);
  return (
    !!url &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.hash
  );
}

export function readWebPushConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): WebPushConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (
    !publicKey ||
    !pushPublicKeySchema.safeParse(publicKey).success ||
    !privateKey ||
    !privateKeyFormat.test(privateKey) ||
    !subject ||
    !isVapidSubject(subject)
  )
    return null;
  try {
    const keyPair = createECDH(curve);
    keyPair.setPrivateKey(Buffer.from(privateKey, "base64url"));
    if (keyPair.getPublicKey("base64url") !== publicKey) return null;
    return { publicKey, privateKey, subject };
  } catch {
    return null;
  }
}

export function isWebPushPublicPoint(key: string): boolean {
  try {
    ECDH.convertKey(key, curve, "base64url");
    return true;
  } catch {
    return false;
  }
}

export function createWebPushTransport(
  config: WebPushConfig,
  fetcher: typeof fetch = fetch,
): WebPushTransport {
  return async (device, payload) => {
    const { endpoint, p256dh, auth } = device;
    if (
      !pushDeviceSchema.safeParse({ endpoint, p256dh, auth }).success ||
      !payload ||
      Buffer.byteLength(payload, "utf8") > maxPayloadBytes
    )
      return "failed";

    try {
      const request = generateRequestDetails(
        {
          endpoint,
          keys: { p256dh, auth },
        },
        payload,
        { vapidDetails: config, TTL: 3600 },
      );
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (value !== undefined) headers.set(name, String(value));
      }
      const response = await fetcher(endpoint, {
        method: "POST",
        headers,
        body: request.body ? Uint8Array.from(request.body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      void response.body?.cancel().catch(() => {});
      if (response.ok) return "accepted";
      return response.status === 404 || response.status === 410
        ? "gone"
        : "failed";
    } catch {
      return "failed";
    }
  };
}
