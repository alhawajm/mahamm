/** Read time at the application boundary and inject this into rule services. */
export interface Clock {
  now(): Date;
}

/** The application's only ambient wall-clock read. Pure rules receive a Clock. */
export const systemClock: Clock = {
  now: () => new Date(),
};

/** Fixed instants are copied so callers cannot accidentally advance the clock. */
export function fixedClock(instant: Date): Clock {
  const timestamp = instant.getTime();
  if (!Number.isFinite(timestamp))
    throw new RangeError("Invalid clock instant.");
  return { now: () => new Date(timestamp) };
}
