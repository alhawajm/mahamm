import { z } from "zod";
import { fixedClock, systemClock, type Clock } from "../lib/clock";

const instant = z.iso.datetime();

function usesFixtureDatabase(config: NodeJS.ProcessEnv): boolean {
  try {
    const url = new URL(config.DATABASE_URL ?? "");
    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      decodeURIComponent(url.pathname).endsWith("_test")
    );
  } catch {
    return false;
  }
}

/** Fixed request time is only available to the isolated development fixture server. */
export function requestClock(
  headers: Pick<Headers, "get">,
  config: NodeJS.ProcessEnv = process.env,
): Clock {
  if (
    config.NODE_ENV !== "development" ||
    config.AUTH_TEST_MODE !== "1" ||
    !usesFixtureDatabase(config)
  )
    return systemClock;

  const supplied = instant.safeParse(headers.get("x-mahamm-test-now"));
  if (!supplied.success) return systemClock;
  const time = new Date(supplied.data);
  return Number.isFinite(time.getTime()) ? fixedClock(time) : systemClock;
}
