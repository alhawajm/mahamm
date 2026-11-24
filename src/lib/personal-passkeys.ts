import { z } from "zod";
import { personalInvitationTokenSchema } from "./personal-invitations";

export const personalPasskeyProviderId = "personal-passkey";
export const personalPasskeyOptionsPath = "/api/auth/personal-passkeys";

export const personalDisplayNameSchema = z.string().trim().min(1).max(100);
export const personalPasskeyRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("sign-in") }),
  z.strictObject({
    kind: z.literal("registration"),
    token: personalInvitationTokenSchema,
    displayName: personalDisplayNameSchema,
  }),
]);

export type PersonalPasskeyRequest = z.infer<
  typeof personalPasskeyRequestSchema
>;
