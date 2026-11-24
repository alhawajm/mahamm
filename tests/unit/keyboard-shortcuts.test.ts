import { describe, expect, it } from "vitest";
import { ignoreShortcut, taskShortcut } from "../../src/lib/keyboard-shortcuts";

const modifiers = {
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
};

describe("task shortcuts", () => {
  it.each([
    ["KeyS", "START"],
    ["KeyD", "COMPLETE"],
    ["KeyB", "BLOCK"],
    ["KeyR", "SEND_FOR_REVIEW"],
  ])("maps physical %s to %s", (code, action) => {
    expect(taskShortcut({ ...modifiers, code }, false)).toBe(action);
  });

  it("uses the blocked state for B", () => {
    expect(taskShortcut({ ...modifiers, code: "KeyB" }, true)).toBe("UNBLOCK");
  });

  it("distinguishes shifting the deadline from completing a task", () => {
    expect(
      taskShortcut({ ...modifiers, code: "KeyD", shiftKey: true }, false),
    ).toBe("SCHEDULE");
    expect(
      taskShortcut({ ...modifiers, code: "KeyR", shiftKey: true }, false),
    ).toBeUndefined();
  });

  it.each(["ctrlKey", "metaKey", "altKey"] as const)(
    "leaves %s combinations to the caller",
    (modifier) => {
      expect(
        taskShortcut({ ...modifiers, code: "KeyD", [modifier]: true }, false),
      ).toBeUndefined();
    },
  );
});

describe("shortcut event guards", () => {
  const ordinary = {
    defaultPrevented: false,
    isComposing: false,
    keyCode: 0,
    repeat: false,
    target: null,
  };

  it("accepts an ordinary keypress", () => {
    expect(ignoreShortcut(ordinary)).toBe(false);
  });

  it.each([
    { keyCode: 229 },
    { isComposing: true },
    { repeat: true },
    { defaultPrevented: true },
  ])("leaves ignored events alone", (overrides) => {
    expect(ignoreShortcut({ ...ordinary, ...overrides })).toBe(true);
  });
});
