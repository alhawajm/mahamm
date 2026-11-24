import { z } from "zod";

const timeOfDay = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);
const deliverySettings = z.strictObject({
  digestEnabled: z.boolean(),
  digestTime: timeOfDay,
  quietStart: timeOfDay,
  quietEnd: timeOfDay,
});

export const personalSettingsActorHeader = "x-mahamm-settings-actor";

export const personalSettingsSchema = deliverySettings.extend({
  profile: z.strictObject({
    nameEn: z.string(),
    nameAr: z.string().nullable(),
    department: z
      .strictObject({ nameEn: z.string(), nameAr: z.string() })
      .nullable(),
  }),
});

export const personalSettingsPatchSchema = deliverySettings
  .partial()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined));

export type PersonalSettings = z.infer<typeof personalSettingsSchema>;
export type PersonalSettingsPatch = z.infer<typeof personalSettingsPatchSchema>;
