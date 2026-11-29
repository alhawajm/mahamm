import { createECDH, randomBytes } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import { pushEndpointFingerprint } from "../../src/lib/push-subscription";
import type { WebPushTransport } from "../../src/server/notify/web-push";
import {
  getPushSubscriptionConfig,
  recordPushDeviceResult,
  removePushSubscription,
  savePushSubscription,
  sendTestPush,
} from "../../src/server/services/push-subscriptions";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("push-devices");
const { database, prefix } = fixtures;
let actors: TaskActors;

function browserSubscription(name: string) {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${prefix}-${name}`,
    keys: {
      auth: randomBytes(16).toString("base64url"),
      p256dh: createECDH("prime256v1").generateKeys("base64url"),
    },
    expirationTime: null,
  };
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.jobRun.deleteMany({
    where: { runKey: { startsWith: `pushTest:${prefix}` } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("a browser device belongs to exactly one account, with no foreign lookup or transfer", async () => {
  const original = browserSubscription("owner");
  const rotated = { ...original, keys: browserSubscription("rotation").keys };
  const fingerprint = await pushEndpointFingerprint(original.endpoint);
  await savePushSubscription(database, actors.owner, original, clock);
  await savePushSubscription(database, actors.owner, rotated, clock);
  await expect(
    getPushSubscriptionConfig(database, actors.owner, null),
  ).resolves.toEqual({ publicKey: null });
  await expect(
    getPushSubscriptionConfig(database, actors.owner, null, fingerprint),
  ).resolves.toEqual({ publicKey: null, registered: true });
  await expect(
    getPushSubscriptionConfig(database, actors.manager, null, fingerprint),
  ).resolves.toEqual({ publicKey: null, registered: false });
  await expect(
    savePushSubscription(database, actors.manager, original, clock),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await removePushSubscription(database, actors.manager, original.endpoint);
  expect(
    await database.pushSubscription.findUnique({
      where: { endpoint: original.endpoint },
    }),
  ).toMatchObject({ userId: actors.owner.id, ...rotated.keys });
  await removePushSubscription(database, actors.owner, original.endpoint);
  await removePushSubscription(database, actors.owner, original.endpoint);
  await expect(
    getPushSubscriptionConfig(database, actors.owner, null, fingerprint),
  ).resolves.toEqual({ publicKey: null, registered: false });
});

test("expired and invalid browser subscriptions fail before storage", async () => {
  const input = browserSubscription("invalid");
  for (const invalid of [
    { ...input, expirationTime: instant.getTime() },
    { ...input, endpoint: "https://example.invalid/internal" },
    { ...input, keys: { ...input.keys, p256dh: "B" + "A".repeat(86) } },
  ])
    await expect(
      savePushSubscription(database, actors.owner, invalid, clock),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(
    await database.pushSubscription.count({
      where: { userId: actors.owner.id },
    }),
  ).toBe(0);
});

test("test sends use only the selected personal device and throttle overlapping sends per account", async () => {
  const first = browserSubscription("first");
  const second = browserSubscription("second");
  const clockBeforeBoundary = fixedClock(new Date(instant.getTime() - 1));
  const accepted = vi.fn<WebPushTransport>().mockResolvedValue("accepted");
  await database.user.update({
    where: { id: actors.owner.id },
    data: { locale: "ar" },
  });
  await Promise.all([
    savePushSubscription(database, actors.owner, first, clock),
    savePushSubscription(database, actors.owner, second, clock),
  ]);
  await expect(
    sendTestPush(database, actors.manager, first.endpoint, clock, accepted),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(accepted).not.toHaveBeenCalled();
  const outcomes = await Promise.all(
    [first, second].map(({ endpoint }) =>
      sendTestPush(
        database,
        actors.owner,
        endpoint,
        clockBeforeBoundary,
        accepted,
      ),
    ),
  );
  expect(outcomes.sort()).toEqual(["accepted", "throttled"]);
  expect(accepted).toHaveBeenCalledTimes(1);
  const [[sent, rawPayload]] = accepted.mock.calls;
  expect([first.endpoint, second.endpoint]).toContain(sent.endpoint);
  expect(JSON.parse(rawPayload)).toEqual({
    title: expect.any(String),
    body: expect.any(String),
    lang: "ar",
    recipientId: actors.owner.id,
    href: "/settings",
  });
  const stored = await database.pushSubscription.findUniqueOrThrow({
    where: { endpoint: sent.endpoint },
  });
  expect(stored.lastSuccessAt).toEqual(clockBeforeBoundary.now());
  await expect(
    sendTestPush(database, actors.owner, second.endpoint, clock, accepted),
  ).resolves.toBe("throttled");
  expect(accepted).toHaveBeenCalledTimes(1);
  const later = fixedClock(new Date(instant.getTime() + 30_000));
  await expect(
    sendTestPush(database, actors.owner, second.endpoint, later, accepted),
  ).resolves.toBe("accepted");
  expect(accepted).toHaveBeenCalledTimes(2);
});

test("an unsuccessful test send preserves the device unless the same subscription is gone", async () => {
  const input = browserSubscription("retire");
  const { endpoint } = input;
  await savePushSubscription(database, actors.owner, input, clock);
  const failed = vi
    .fn<WebPushTransport>()
    .mockRejectedValue(new Error("Synthetic provider diagnostics"));
  await expect(
    sendTestPush(database, actors.owner, endpoint, clock, failed),
  ).resolves.toBe("failed");
  const original = await database.pushSubscription.findUniqueOrThrow({
    where: { endpoint },
  });
  expect(original.lastSuccessAt).toBeNull();

  const renewed = { ...input, keys: browserSubscription("renewal").keys };
  await savePushSubscription(database, actors.owner, renewed, clock);
  await recordPushDeviceResult(database, original, "gone", instant);
  expect(
    await database.pushSubscription.findUnique({ where: { endpoint } }),
  ).toMatchObject(renewed.keys);
  const gone = vi.fn<WebPushTransport>().mockResolvedValue("gone");
  const later = fixedClock(new Date(instant.getTime() + 30_000));
  await expect(
    sendTestPush(database, actors.owner, endpoint, later, gone),
  ).resolves.toBe("gone");
  expect(
    await database.pushSubscription.findUnique({ where: { endpoint } }),
  ).toBeNull();
  expect(
    await database.jobRun.findMany({
      where: { runKey: { startsWith: `pushTest:${prefix}` } },
      orderBy: { startedAt: "asc" },
      select: { ok: true, details: true },
    }),
  ).toEqual([
    { ok: true, details: { state: "failed" } },
    { ok: true, details: { state: "gone" } },
  ]);
});
