export const myDayKey = (actorId: string) => ["my-day", actorId] as const;
export const myTasksKey = (actorId: string) =>
  [...myDayKey(actorId), "all-tasks"] as const;
