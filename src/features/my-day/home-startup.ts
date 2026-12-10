interface HomeStartupPress {
  button: HTMLButtonElement;
  taskId: string;
  action: string;
}

declare global {
  interface Window {
    mahammTakeHomeAction?: (
      list: HTMLDivElement | null,
    ) => HomeStartupPress | undefined;
  }
}

// Preserve a single direct task action while the initial Home view hydrates.
export const homeStatusStartup = `(() => {
  if (location.pathname !== "/") return;
  let pending;

  const taskId = (button) => button.closest("[data-task-id]")?.dataset.taskId;

  function clear() {
    pending?.button.removeAttribute("aria-busy");
    pending = undefined;
  }

  function queue(event) {
    if (!event.isTrusted) return;
    const button = event.target instanceof Element
      ? event.target.closest("[data-startup-task-action]")
      : null;
    const id = button && taskId(button);
    if (
      location.pathname !== "/" ||
      !(button instanceof HTMLButtonElement) ||
      !id ||
      !button.closest("[data-my-day-list]") ||
      button.matches(":disabled") ||
      !navigator.onLine
    ) {
      clear();
      return;
    }
    if (pending?.button !== button) {
      clear();
      pending = { button, taskId: id, action: button.dataset.startupTaskAction };
      button.setAttribute("aria-busy", "true");
    }
    event.stopPropagation();
  }

  function cancelOnKey(event) {
    if (event.isTrusted && (event.key === "Escape" || event.key === "Tab")) clear();
  }

  function stop() {
    clear();
    document.removeEventListener("click", queue, true);
    document.removeEventListener("keydown", cancelOnKey, true);
    window.removeEventListener("pagehide", clear);
    window.removeEventListener("popstate", clear);
    delete window.mahammTakeHomeAction;
  }

  document.addEventListener("click", queue, true);
  document.addEventListener("keydown", cancelOnKey, true);
  window.addEventListener("pagehide", clear);
  window.addEventListener("popstate", clear);

  window.mahammTakeHomeAction = (list) => {
    const press = pending;
    stop();
    if (
      location.pathname === "/" &&
      press?.button.isConnected &&
      list?.contains(press.button) &&
      !press.button.matches(":disabled") &&
      taskId(press.button) === press.taskId &&
      press.button.dataset.startupTaskAction === press.action
    ) return press;
  };
})();`;
