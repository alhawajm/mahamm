import { z } from "zod";
import { taskIdentifierSchema } from "./tasks";

export const captureReplayHeaders = {
  actor: "x-mahamm-capture-actor",
  id: "x-mahamm-capture-id",
  capturedAt: "x-mahamm-captured-at",
} as const;
export const captureReplayVersionHeader = "x-mahamm-capture-replay";

export const captureReplaySchema = z.strictObject({
  actorId: taskIdentifierSchema,
  id: z
    .uuid()
    .length(36)
    .transform((value) => value.toLowerCase()),
  capturedAt: z.iso.datetime({ offset: true }).refine((value) => {
    const date = new Date(value);
    return (
      Number.isFinite(date.getTime()) &&
      date.getUTCFullYear() >= 1 &&
      date.getUTCFullYear() <= 9999
    );
  }),
});

export type CaptureReplay = z.infer<typeof captureReplaySchema>;
