import { z } from "zod";
import { taskIdentifierSchema } from "./tasks";

export const attachmentByteLimit = 25 * 1024 * 1024;
export const attachmentFileNameHeader = "x-mahamm-file-name";
export const attachmentUploadIdHeader = "x-mahamm-upload-id";
export const attachmentActorHeader = "x-mahamm-attachment-actor";

const fileName = z
  .string()
  .transform((value) => value.normalize("NFC").trim())
  .pipe(
    z
      .string()
      .min(1)
      .max(255)
      .refine(
        (value) =>
          value.isWellFormed() &&
          value !== "." &&
          value !== ".." &&
          !/[\\/\p{Cc}\p{Bidi_Control}]/u.test(value),
      ),
  );
const mime = z
  .string()
  .trim()
  .toLowerCase()
  .max(127)
  .regex(/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u);

export const attachmentUploadMetadataSchema = z.strictObject({
  fileName,
  declaredMime: mime.optional().default("application/octet-stream"),
  uploadId: z.uuid().transform((value) => value.toLowerCase()),
});

export const attachmentFileSchema = z.strictObject({
  id: taskIdentifierSchema,
  fileName,
  mime,
  size: z.number().int().min(0).max(attachmentByteLimit),
  hasThumbnail: z.boolean(),
  canRemove: z.boolean(),
});

export const attachmentListSchema = z.strictObject({
  canAdd: z.boolean(),
  files: z.array(attachmentFileSchema),
});

export type AttachmentFile = z.infer<typeof attachmentFileSchema>;
export type AttachmentList = z.infer<typeof attachmentListSchema>;
