"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "../../components/ui/overlays";
import {
  initializeOfflineCaptureQueue,
  listOfflineCaptures,
  replayOfflineCaptures,
  subscribeOfflineCaptures,
  type OfflineCapture,
} from "./offline-queue";

export function useCaptureQueue(actorId: string, refresh: () => Promise<void>) {
  const t = useTranslations("Capture");
  const toast = useToast("capture");
  const [entries, setEntries] = useState<OfflineCapture[]>([]);
  const refreshRef = useRef(refresh);
  const reloadRef = useRef<() => Promise<void>>(async () => undefined);
  const syncRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    let mounted = true;
    let syncing = false;
    async function reload() {
      const current = await listOfflineCaptures(actorId).catch(() => null);
      if (mounted && current) setEntries(current);
      return current;
    }
    async function sync() {
      if (!navigator.onLine || syncing) return;
      syncing = true;
      try {
        const current = await reload();
        if (!mounted || !current?.some((entry) => entry.state === "queued"))
          return;
        const result = await replayOfflineCaptures(actorId);
        if (!mounted) return;
        const count = result.sent.filter((entry) => entry.task).length;
        if (count) {
          toast({
            message: t("offlineSynced", { count, number: String(count) }),
          });
          void refreshRef.current();
        }
      } catch {
        // Queue reads and sends can be retried by reconnecting or using Sync now.
      } finally {
        syncing = false;
        if (mounted) void reload();
      }
    }
    reloadRef.current = async () => {
      await reload();
    };
    syncRef.current = sync;
    const unsubscribe = subscribeOfflineCaptures((changedActor) => {
      if (changedActor !== actorId) return;
      void reload();
      if (navigator.onLine) void refreshRef.current();
    });
    void Promise.resolve(initializeOfflineCaptureQueue()).catch(() => {});
    if (navigator.onLine) void sync();
    else void reload();
    const onVisible = () => {
      if (document.visibilityState === "visible") void sync();
    };
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      mounted = false;
      unsubscribe();
      window.removeEventListener("online", sync);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [actorId, t, toast]);

  const reload = useCallback(() => reloadRef.current(), []);
  const sync = useCallback(() => syncRef.current(), []);
  return { entries, reload, sync };
}
