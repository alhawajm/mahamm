import { expect, test } from "vitest";
import { fixedClock } from "../../src/lib/clock";
import {
  issuePushActionToken,
  readPushActionSecret,
  verifyPushActionToken,
} from "../../src/server/notify/push-action-token";

const instant = new Date("2026-10-28T07:00:00.000Z");
const clock = fixedClock(instant);
const secret = "test-push-actions-only-32-byte-key";
const claims = {
  notificationId: "notice-1",
  taskId: "task-1",
  userId: "owner-1",
  action: "DONE" as const,
  lastActivityAt: "2026-10-22T07:00:00.000Z",
};

test("a signed action is valid from issuance until 24 hours exactly", () => {
  const token = issuePushActionToken(claims, secret, clock);
  expect(verifyPushActionToken(token, secret, instant)).toEqual(claims);
  expect(
    verifyPushActionToken(token, secret, new Date("2026-10-29T06:59:59.999Z")),
  ).toEqual(claims);
  expect(
    verifyPushActionToken(token, secret, new Date("2026-10-29T07:00:00.000Z")),
  ).toBeNull();
  expect(
    verifyPushActionToken(token, secret, new Date("2026-10-28T06:59:59.999Z")),
  ).toBeNull();
});

test("the version, bytes, action and dedicated key must match", () => {
  const token = issuePushActionToken(claims, secret, clock);
  const [, body, signature] = token.split(".");
  const modified = Buffer.from(
    JSON.stringify({
      ...claims,
      taskId: "task-2",
      issuedAt: instant.getTime(),
    }),
  ).toString("base64url");
  const bad = [
    `v2.${body}.${signature}`,
    `v1.${modified}.${signature}`,
    `v1.${body}.${signature}=`,
    `v1.${body}.${"A".repeat(43)}`,
    `v1.${"A".repeat(2048)}.${signature}`,
  ];
  for (const invalid of bad)
    expect(verifyPushActionToken(invalid, secret, instant)).toBeNull();
  expect(verifyPushActionToken(token, `${secret}-other`, instant)).toBeNull();
});

test("refuses unsigned issuance or invalid target claims", () => {
  expect(readPushActionSecret(undefined)).toBeNull();
  expect(readPushActionSecret("too short")).toBeNull();
  expect(readPushActionSecret(` ${secret} `)).toBe(secret);
  expect(() => issuePushActionToken(claims, "", clock)).toThrow(RangeError);
  expect(() =>
    issuePushActionToken({ ...claims, taskId: "" }, secret, clock),
  ).toThrow();
});
