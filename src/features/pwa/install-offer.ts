"use client";

import { useSyncExternalStore } from "react";

type InstallRuntime = {
  hasOffer: () => boolean;
  subscribe: (listener: () => void) => () => void;
  takeOffer: () => { prompt: () => Promise<unknown> } | undefined;
};

function runtime() {
  return (window as Window & { mahammInstall?: InstallRuntime }).mahammInstall;
}

function subscribe(listener: () => void) {
  return runtime()?.subscribe(listener) ?? (() => {});
}

const browserOffer = () => runtime()?.hasOffer() ?? false;
const noOffer = () => false;

export function useInstallOffer() {
  return useSyncExternalStore(subscribe, browserOffer, noOffer);
}

export async function promptInstall() {
  try {
    // The native call runs in the user's gesture, before any await.
    await runtime()?.takeOffer()?.prompt();
  } catch {
    // The browser may withdraw its offer. Any later offer has its own event.
  }
}
