const editing =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"], [role="menu"], [role="listbox"]';

export function isEditingShortcutTarget(target: EventTarget | null): boolean {
  return (
    typeof Element !== "undefined" &&
    target instanceof Element &&
    Boolean(target.closest(editing))
  );
}

export function ignoreShortcut(
  event: Pick<
    KeyboardEvent,
    "defaultPrevented" | "isComposing" | "keyCode" | "repeat" | "target"
  >,
): boolean {
  return (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat ||
    isEditingShortcutTarget(event.target)
  );
}

export const navigationShortcuts = new Map([
  ["KeyD", "/"],
  ["KeyI", "/inbox"],
  ["KeyT", "/team"],
  ["KeyP", "/projects"],
]);

/** Physical keys keep shortcuts consistent across keyboard layouts. */
export function taskShortcut(
  event: Pick<
    KeyboardEvent,
    "code" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey"
  >,
  blocked: boolean,
) {
  if (event.ctrlKey || event.metaKey || event.altKey) return undefined;
  if (event.shiftKey) return event.code === "KeyD" ? "SCHEDULE" : undefined;
  switch (event.code) {
    case "KeyS":
      return "START";
    case "KeyB":
      return blocked ? "UNBLOCK" : "BLOCK";
    case "KeyR":
      return "SEND_FOR_REVIEW";
    case "KeyD":
      return "COMPLETE";
    default:
      return undefined;
  }
}
