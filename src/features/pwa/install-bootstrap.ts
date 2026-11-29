// Capture the browser's offer before React hydration and keep it in this tab.
export const installBootstrap = `(() => {
  if (window.mahammInstall) return;
  const standalone = window.matchMedia('(display-mode: standalone)');
  const listeners = new Set();
  let offer;
  let installed = false;
  const isInstalled = () => installed || standalone.matches || navigator.standalone === true;
  const hasOffer = () => Boolean(offer && !isInstalled());
  const publish = () => {
    for (const listener of listeners) listener();
  };

  window.mahammInstall = {
    hasOffer,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    takeOffer() {
      if (!hasOffer()) return;
      const current = offer;
      offer = undefined;
      publish();
      return current;
    },
  };

  window.addEventListener('beforeinstallprompt', (event) => {
    if (typeof event.prompt !== 'function') return;
    event.preventDefault();
    offer = isInstalled() ? undefined : event;
    publish();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    offer = undefined;
    publish();
  });
  standalone.addEventListener?.('change', publish);
})();`;
