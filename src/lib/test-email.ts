import { z } from "zod";
import { taskIdentifierSchema } from "./tasks";

export const testEmailInput = z
  .object({ actorId: taskIdentifierSchema })
  .strict();
export const testEmailResult = z
  .object({
    status: z.enum(["accepted", "retryable", "rejected", "unknown"]),
  })
  .strict();
