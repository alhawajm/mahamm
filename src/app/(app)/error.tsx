"use client";

import { RouteFeedback } from "../../components/shell/route-placeholder";

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <RouteFeedback kind="error" retry={reset} />;
}
