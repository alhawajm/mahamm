"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { CaptureProvider } from "../features/capture/provider";
import { ToastProvider } from "./ui/overlays";

/** Mounted per actor/role. Queries never suspend; resource guards stay unstreamed. */
export function AppDataProvider({
  actorId,
  children,
}: {
  actorId: string;
  children: ReactNode;
}) {
  const t = useTranslations("Capture");
  const presenting = usePathname() === "/review/present";
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: false,
            refetchOnWindowFocus: true,
            refetchOnReconnect: "always",
          },
          mutations: { retry: false, networkMode: "always" },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <ToastProvider
        viewportLabel={t("toastRegion")}
        closeLabel={t("closeToast")}
        mutedScope={presenting ? "capture" : undefined}
      >
        <CaptureProvider actorId={actorId}>{children}</CaptureProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}
