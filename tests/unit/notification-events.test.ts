import { expect, test } from "vitest";
import {
  commentNoticeRecipients,
  notificationDedupeKey,
} from "../../src/lib/notification-events";

test("a selected mention replaces a generic comment notice for that participant only", () => {
  expect(
    commentNoticeRecipients(
      ["owner", "requester", "owner", "helper", "second-helper"],
      ["second-helper", "outsider", "owner", "outsider"],
    ),
  ).toEqual({
    mentioned: ["second-helper", "outsider", "owner"],
    commented: ["requester", "helper"],
  });
  expect(commentNoticeRecipients(["owner", "owner"], [])).toEqual({
    mentioned: [],
    commented: ["owner"],
  });
});

test("dedupe keys preserve event type, cycle, task and recipient boundaries", () => {
  const key = notificationDedupeKey("REQUEST_RECEIVED", ["task", 0], "viewer");
  expect(key).toBe(
    notificationDedupeKey("REQUEST_RECEIVED", ["task", 0], "viewer"),
  );
  expect(key).not.toBe(
    notificationDedupeKey("REQUEST_RECEIVED", ["task", 1], "viewer"),
  );
  expect(key).not.toBe(
    notificationDedupeKey("REQUEST_ANSWERED", ["task", 0], "viewer"),
  );
  expect(key).not.toBe(
    notificationDedupeKey("REQUEST_RECEIVED", ["another-task", 0], "viewer"),
  );
  expect(key).not.toBe(
    notificationDedupeKey("REQUEST_RECEIVED", ["task", 0], "another-viewer"),
  );
  expect(notificationDedupeKey("COMMENT", ["a:b"], "c")).not.toBe(
    notificationDedupeKey("COMMENT", ["a"], "b:c"),
  );
});
