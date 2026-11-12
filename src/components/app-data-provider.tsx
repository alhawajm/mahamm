"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { ToastProvider } from "./ui/overlays";

/** Mounted per actor/role. Queries never suspend; resource guards stay unstreamed. */
export function AppDataProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Projects");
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
      >
        {children}
      </ToastProvider>
    </QueryClientProvider>
  );
}
