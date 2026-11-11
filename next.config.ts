import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  reactStrictMode: true,
  devIndicators: false,
  experimental: {
    authInterrupts: true,
    // Persisted dev graphs repeatedly reloaded after structural route edits.
    turbopackFileSystemCacheForDev: false,
  },
  // OAuth callbacks and search URLs can carry credentials or private input.
  logging: { incomingRequests: false },
};

export default withNextIntl(nextConfig);
