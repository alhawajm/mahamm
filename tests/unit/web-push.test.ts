import { createECDH, randomBytes } from "node:crypto";
import { expect, test, vi } from "vitest";
import {
  pushEndpointFingerprint,
  pushEndpointSchema,
  pushSubscriptionSchema,
} from "../../src/lib/push-subscription";
import {
  createWebPushTransport,
  isWebPushPublicPoint,
  readWebPushConfig,
} from "../../src/server/notify/web-push";

const device = {
  endpoint: "https://fcm.googleapis.com/fcm/send/test-fixture",
  p256dh: createECDH("prime256v1").generateKeys("base64url"),
  auth: randomBytes(16).toString("base64url"),
};
const pair = createECDH("prime256v1");
pair.generateKeys();
const privateKey = pair.getPrivateKey();
const privateKeyBytes = Buffer.alloc(32);
privateKey.copy(privateKeyBytes, privateKeyBytes.length - privateKey.length);
const env = {
  VAPID_PUBLIC_KEY: pair.getPublicKey("base64url"),
  VAPID_PRIVATE_KEY: privateKeyBytes.toString("base64url"),
  VAPID_SUBJECT: "mailto:push@example.invalid",
};

test("device URLs are canonical HTTPS addresses on the supported browser providers", async () => {
  for (const url of [
    device.endpoint,
    "https://updates.push.services.mozilla.com/wpush/v2/fixture",
    "https://web.push.apple.com/fixture",
    "https://shard-1.web.push.apple.com/fixture",
  ])
    expect(pushEndpointSchema.safeParse(url).success).toBe(true);
  for (const url of [
    "not a browser endpoint",
    "http://fcm.googleapis.com/fixture",
    "https://push.apple.com/fixture",
    "https://web.push.apple.com.example.invalid/fixture",
    "https://fcm.googleapis.com.example.invalid/fixture",
    "https://other.googleapis.com/fixture",
    "https://fcm.googleapis.com:9443/fixture",
    "https://fcm.googleapis.com/",
    "https://user:password@fcm.googleapis.com/fixture",
    "https://fcm.googleapis.com/fixture#secret",
    "https://127.0.0.1/fixture",
    "https://[::1]/fixture",
    "https://fcm.googleapis.com\\@example.invalid/fixture",
  ])
    expect(pushEndpointSchema.safeParse(url).success).toBe(false);

  const { endpoint, p256dh, auth } = device;
  expect(
    pushSubscriptionSchema.safeParse({
      endpoint,
      keys: { p256dh, auth },
      expirationTime: null,
    }).success,
  ).toBe(true);
  expect(
    pushSubscriptionSchema.safeParse({
      endpoint,
      keys: { p256dh, auth: auth + "=" },
    }).success,
  ).toBe(false);
  expect(
    pushSubscriptionSchema.safeParse({
      endpoint,
      keys: { p256dh: p256dh.slice(1), auth },
    }).success,
  ).toBe(false);
  expect(await pushEndpointFingerprint(endpoint)).toMatch(/^[a-f0-9]{64}$/u);
  expect(isWebPushPublicPoint(p256dh)).toBe(true);
  expect(isWebPushPublicPoint("B" + "A".repeat(86))).toBe(false);
});

test("only a valid matching VAPID keypair and contact subject enable push", () => {
  expect(readWebPushConfig(env)).toEqual({
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT,
  });
  expect(readWebPushConfig({})).toBeNull();
  expect(
    readWebPushConfig({ ...env, VAPID_PUBLIC_KEY: device.p256dh }),
  ).toBeNull();
  expect(
    readWebPushConfig({ ...env, VAPID_PRIVATE_KEY: "A".repeat(43) }),
  ).toBeNull();
  expect(readWebPushConfig({ ...env, VAPID_SUBJECT: "mailto:bad" })).toBeNull();
  expect(
    readWebPushConfig({ ...env, VAPID_SUBJECT: "http://example.invalid" }),
  ).toBeNull();
  expect(
    readWebPushConfig({
      ...env,
      VAPID_SUBJECT: "https://example.invalid/contact",
    }),
  ).not.toBeNull();
});

test("sender encrypts one request and never follows redirects or exposes provider errors", async () => {
  const config = readWebPushConfig(env);
  if (!config)
    throw new Error("Expected the synthetic signing keypair to be valid.");
  const fetcher = vi.fn<typeof fetch>();
  for (const status of [201, 404, 410, 307, 401, 429, 500])
    fetcher.mockResolvedValueOnce(new Response(null, { status }));
  fetcher.mockRejectedValueOnce(new Error("Synthetic provider error"));
  const send = createWebPushTransport(config, fetcher);
  const outcomes = [];
  const payload = "Synthetic private fixture body";
  for (let index = 0; index < 8; index++)
    outcomes.push(await send(device, payload));
  expect(outcomes).toEqual([
    "accepted",
    "gone",
    "gone",
    "failed",
    "failed",
    "failed",
    "failed",
    "failed",
  ]);
  expect(fetcher).toHaveBeenCalledTimes(8);
  for (const [url, request] of fetcher.mock.calls) {
    expect(url).toBe(device.endpoint);
    expect(request).toMatchObject({
      method: "POST",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    expect(new Headers(request?.headers).get("content-encoding")).toBe(
      "aes128gcm",
    );
    expect(new Headers(request?.headers).get("authorization")).toMatch(
      /^vapid /u,
    );
    expect(Buffer.from(request?.body as Uint8Array).includes(payload)).toBe(
      false,
    );
  }
  expect(
    await send(
      { ...device, endpoint: "https://example.invalid/fixture" },
      payload,
    ),
  ).toBe("failed");
  expect(await send({ ...device, p256dh: "B" + "A".repeat(86) }, payload)).toBe(
    "failed",
  );
  expect(await send(device, "ض".repeat(2_000))).toBe("failed");
  expect(fetcher).toHaveBeenCalledTimes(8);
});
