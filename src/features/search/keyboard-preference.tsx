"use client";

import {
  createContext,
  useCallback,
  useContext,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

const changeEvent = "mahamm:shortcuts-changed";
const ShortcutPreference = createContext<{
  enabled: boolean;
  setEnabled(enabled: boolean): void;
}>({
  enabled: true,
  setEnabled: () => {},
});

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(changeEvent, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(changeEvent, listener);
  };
}

export function ShortcutPreferenceProvider({
  actorId,
  children,
}: {
  actorId: string;
  children: ReactNode;
}) {
  const key = `mahamm:shortcuts:${actorId}`;
  const [fallback, setFallback] = useState<boolean | null>(null);
  const read = useCallback(() => {
    try {
      return localStorage.getItem(key) !== "off";
    } catch {
      return true;
    }
  }, [key]);
  const enabled = useSyncExternalStore(subscribe, read, () => true);

  function setEnabled(next: boolean) {
    try {
      if (next) localStorage.removeItem(key);
      else localStorage.setItem(key, "off");
      setFallback(null);
      window.dispatchEvent(new Event(changeEvent));
    } catch {
      setFallback(next);
    }
  }

  return (
    <ShortcutPreference.Provider
      value={{ enabled: fallback ?? enabled, setEnabled }}
    >
      {children}
    </ShortcutPreference.Provider>
  );
}

export function useShortcutPreference() {
  return useContext(ShortcutPreference);
}
