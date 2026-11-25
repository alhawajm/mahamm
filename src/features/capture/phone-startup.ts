export const phoneCaptureTriggerId = "phone-capture-trigger";

declare global {
  interface Window {
    mahammTakePhoneCapture?: (trigger: HTMLButtonElement | null) => boolean;
  }
}

// This fixed script runs before React. It keeps only the current button in memory.
export const phoneCaptureStartup = `(() => {
  let pending = null;

  function clear() {
    pending?.removeAttribute("aria-busy");
    pending = null;
  }

  function queue(event) {
    if (!event.isTrusted) return;
    const button = event.target instanceof Element
      ? event.target.closest("button#${phoneCaptureTriggerId}")
      : null;
    if (pending !== button) clear();
    if (!button) return;
    pending = button;
    button.setAttribute("aria-busy", "true");
    event.stopPropagation();
  }

  function cancelOnKey(event) {
    if (event.isTrusted && (event.key === "Escape" || event.key === "Tab")) clear();
  }

  document.addEventListener("click", queue, true);
  document.addEventListener("keydown", cancelOnKey, true);
  window.addEventListener("pagehide", clear);

  window.mahammTakePhoneCapture = (trigger) => {
    const open = trigger?.isConnected && pending === trigger;
    clear();
    document.removeEventListener("click", queue, true);
    document.removeEventListener("keydown", cancelOnKey, true);
    window.removeEventListener("pagehide", clear);
    delete window.mahammTakePhoneCapture;
    return Boolean(open);
  };
})();`;
