import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Clock } from "../../lib/clock";
import { taskIdentifierSchema } from "../../lib/tasks";
import { taskInstant } from "../services/task-transaction";

const tokenLifetime = 24 * 60 * 60 * 1000;
const secretLength = 32;
const claimsSchema = z.strictObject({
  notificationId: taskIdentifierSchema,
  taskId: taskIdentifierSchema,
  userId: taskIdentifierSchema,
  deviceId: taskIdentifierSchema.optional(),
  lastActivityAt: z.iso.datetime(),
  action: z.enum(["STILL_ON_IT", "BLOCK", "DONE"]),
});
type PushActionClaims = z.infer<typeof claimsSchema>;

const payloadSchema = claimsSchema.extend({
  issuedAt: z.number().int().nonnegative(),
});
const tokenSchema = z
  .string()
  .max(2048)
  .regex(/^v1\.[\w-]+\.[\w-]{43}$/u);
export const pushActionRequestSchema = z.strictObject({
  token: z.string().min(1).max(2048),
  reason: z.string().optional(),
});

export function readPushActionSecret(value: string | undefined) {
  const secret = value?.trim();
  return secret && Buffer.byteLength(secret, "utf8") >= secretLength
    ? secret
    : null;
}

function sign(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret)
    .update("mahamm:push-action:v1\0")
    .update(payload, "utf8")
    .digest();
}

/** Issue at eventual push delivery, so time held in quiet hours preserves validity. */
export function issuePushActionToken(
  claims: PushActionClaims,
  secret: string,
  clock: Clock,
): string {
  const key = readPushActionSecret(secret);
  if (!key) throw new RangeError("A push action signing key is required.");
  const payload = payloadSchema.parse({
    ...claims,
    issuedAt: taskInstant(clock).getTime(),
  });
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return `v1.${encoded}.${sign(encoded, key).toString("base64url")}`;
}

export function verifyPushActionToken(
  token: string,
  secret: string,
  now: Date,
): PushActionClaims | null {
  const key = readPushActionSecret(secret);
  if (!key || !tokenSchema.safeParse(token).success) return null;
  const [, encoded, supplied] = token.split(".");
  const signature = Buffer.from(supplied, "base64url");
  if (
    signature.toString("base64url") !== supplied ||
    !timingSafeEqual(signature, sign(encoded, key))
  )
    return null;

  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const payload = payloadSchema.safeParse(json);
  if (!payload.success) return null;
  const { issuedAt, ...claims } = payload.data;
  const age = now.getTime() - issuedAt;
  return age >= 0 && age < tokenLifetime ? claims : null;
}
