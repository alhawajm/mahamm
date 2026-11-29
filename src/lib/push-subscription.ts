import { z } from "zod";

const pushHosts = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
]);
const applePushHost =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+push\.apple\.com$/u;

export const pushEndpointSchema = z
  .string()
  .max(4096)
  .refine((endpoint) => {
    try {
      const url = new URL(endpoint);
      return (
        url.href === endpoint &&
        url.protocol === "https:" &&
        !url.port &&
        !url.username &&
        !url.password &&
        !endpoint.includes("#") &&
        url.pathname !== "/" &&
        (pushHosts.has(url.hostname) || applePushHost.test(url.hostname))
      );
    } catch {
      return false;
    }
  });

export const pushPublicKeySchema = z
  .string()
  .regex(/^B[A-P][A-Za-z0-9_-]{84}[AEIMQUYcgkosw048]$/u);
const pushAuthKeySchema = z.string().regex(/^[A-Za-z0-9_-]{21}[AQgw]$/u);

export const pushDeviceSchema = z.strictObject({
  endpoint: pushEndpointSchema,
  p256dh: pushPublicKeySchema,
  auth: pushAuthKeySchema,
});
export type WebPushDevice = z.infer<typeof pushDeviceSchema>;

export const pushSubscriptionSchema = z.strictObject({
  endpoint: pushEndpointSchema,
  keys: z.strictObject({
    p256dh: pushPublicKeySchema,
    auth: pushAuthKeySchema,
  }),
  expirationTime: z.number().int().nonnegative().nullable().optional(),
});

export const pushEndpointInputSchema = z.strictObject({
  endpoint: pushEndpointSchema,
});
export const pushFingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/u);
export const pushSubscriptionConfigSchema = z.strictObject({
  publicKey: pushPublicKeySchema.nullable(),
  registered: z.boolean().optional(),
});

export async function pushEndpointFingerprint(
  endpoint: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(endpoint),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
