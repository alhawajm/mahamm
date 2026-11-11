import { parseISO } from "date-fns/parseISO";
import { fixedClock, systemClock, type Clock } from "../../lib/clock";

/** Simulation requires an explicit offset; parsing never depends on host TZ. */
export function tickClock(args: readonly string[]): Clock {
  if (args.length === 0) return systemClock;
  if (args.length !== 1 || !args[0].startsWith("--now="))
    throw new RangeError("Expected only an optional --now=ISO argument.");
  const value = args[0].slice("--now=".length);
  const match = value.match(
    /^(?!0000)\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/,
  );
  const instant = parseISO(value);
  if (match?.[0] !== value || !Number.isFinite(instant.getTime()))
    throw new RangeError(
      "Simulation requires a valid ISO instant with an explicit offset.",
    );
  return fixedClock(instant);
}
