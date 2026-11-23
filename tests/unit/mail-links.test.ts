import { describe, expect, it } from "vitest";
import {
  mailSignInPath,
  mailWelcomePath,
  readMailReturnTo,
} from "../../src/lib/mail-links";

describe("email return targets", () => {
  it.each([
    "/",
    "/tasks/cm8c14z3l0000vp9mabg04flb",
    "/tasks/seed-task_private-ali",
    "/inbox?tab=received&task=seed-task-request-chairman",
  ])("preserves only the approved local shape %s", (target) => {
    expect(readMailReturnTo(target)).toBe(target);
    expect(mailSignInPath(target)).toBe(
      `/sign-in?returnTo=${encodeURIComponent(target)}`,
    );
    expect(mailWelcomePath(target)).toBe(
      `/welcome?returnTo=${encodeURIComponent(target)}`,
    );
  });

  it.each([
    "",
    "/projects/seed-project-gala",
    "/tasks/",
    "/tasks/../seed-task",
    "/tasks/%2e%2e",
    "/tasks/seed%2ftask",
    "/tasks/seed-task/",
    "/tasks/seed-task?tab=received",
    "/tasks/seed-task#item",
    "//outlook.example/tasks/seed-task",
    "https://outlook.example/tasks/seed-task",
    "/\\outlook.example/tasks/seed-task",
    "/tasks/seed-task\n",
    "/tasks/seed-task\r",
    "/tasks/seed-task\t",
    "/tasks/seed-task\u0000",
    `/tasks/${"a".repeat(129)}`,
    "/inbox?tab=sent&task=seed-task",
    "/inbox?tab=received",
    "/inbox?tab=received&task=seed-task&task=another",
    "/inbox?tab=received&tab=sent&task=seed-task",
    "/inbox?task=seed-task&tab=received",
    "/inbox?tab=received&task=%2Fseed-task",
  ])("drops a destination that cannot safely identify work %j", (target) => {
    expect(readMailReturnTo(target)).toBeNull();
    expect(mailSignInPath(target)).toBe("/sign-in");
    expect(mailWelcomePath(target)).toBe("/welcome");
  });

  it("rejects duplicate redirect parameters and nonstring input", () => {
    expect(readMailReturnTo(["/tasks/seed-task", "/"])).toBeNull();
    expect(readMailReturnTo(undefined)).toBeNull();
    expect(readMailReturnTo(null)).toBeNull();
    expect(readMailReturnTo({ returnTo: "/tasks/seed-task" })).toBeNull();
    expect(mailSignInPath(null)).toBe("/sign-in");
    expect(mailWelcomePath(null)).toBe("/welcome");
  });
});
