import { z } from "zod";
import { eventTemplateItemLimit } from "./event-plan";
import { taskIdentifierSchema } from "./tasks";

export const eventTemplateActorHeader = "x-mahamm-event-template-actor";
export const eventTemplateOffsetLimit = 3650;
export const eventTemplateTitleLimit = 240;
export const eventTemplateNameLimit = 120;
export const eventTemplateDescriptionLimit = 1000;
export const eventTemplateChecklistLimit = 30;

const id = taskIdentifierSchema;
const revision = z.string().regex(/^[a-f0-9]{64}$/u);
const text = (maximum: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine((value) => !value.includes("\u0000"));
const checklist = z
  .array(text(eventTemplateTitleLimit))
  .max(eventTemplateChecklistLimit);
const item = z.strictObject({
  title: text(eventTemplateTitleLimit),
  offsetDays: z
    .number()
    .int()
    .min(-eventTemplateOffsetLimit)
    .max(eventTemplateOffsetLimit),
  checklist,
});
const names = {
  nameEn: text(eventTemplateNameLimit),
  nameAr: text(eventTemplateNameLimit),
  description: text(eventTemplateDescriptionLimit).nullable(),
};

export const eventTemplateSchema = z.strictObject({
  id,
  ...names,
  items: z.array(item.extend({ id })),
});
export type EventTemplate = z.infer<typeof eventTemplateSchema>;

export const eventTemplateCatalogSchema = z.strictObject({
  actorId: id,
  templates: z.array(eventTemplateSchema),
});

const eventTemplateInput = z.strictObject({
  ...names,
  items: z
    .array(item.extend({ id: id.optional() }))
    .min(1)
    .max(eventTemplateItemLimit)
    .refine((items) => {
      const ids = items.flatMap(({ id }) => (id ? [id] : []));
      return new Set(ids).size === ids.length;
    }),
});
export function eventTemplateFitsRequest(value: unknown) {
  return (
    new TextEncoder().encode(JSON.stringify(value)).byteLength <= 64 * 1024
  );
}

export const eventTemplateSaveSchema = eventTemplateInput.refine(
  eventTemplateFitsRequest,
);
export const eventTemplatePatchSchema = eventTemplateInput
  .extend({ revision })
  .refine(eventTemplateFitsRequest);
export type EventTemplateInput = z.infer<typeof eventTemplateSaveSchema>;
export type EventTemplatePatch = z.infer<typeof eventTemplatePatchSchema>;

export const eventTemplateEditorEntrySchema = z.strictObject({
  template: eventTemplateSchema,
  revision,
});
export type EventTemplateEditorEntry = z.infer<
  typeof eventTemplateEditorEntrySchema
>;

export const eventTemplateWriteResultSchema =
  eventTemplateEditorEntrySchema.extend({
    actorId: id,
  });

const standardEventRows = [
  [-56, "Confirm event date, budget and goals"],
  [-56, "Shortlist and book venue"],
  [-49, "Guest list draft"],
  [-42, "Sponsor outreach list"],
  [-42, "Event branding and key visual"],
  [-35, "Invitations designed"],
  [-28, "Invitations sent"],
  [-28, "Catering and AV booked"],
  [-21, "Social media plan"],
  [-14, "RSVP follow-up"],
  [-14, "Run-of-show draft"],
  [-7, "Final headcount to venue and caterer"],
  [-7, "Printed materials and signage ready"],
  [-2, "Full rehearsal / venue walkthrough"],
  [0, "Event day checklist"],
  [3, "Thank-you messages and photo sharing"],
  [7, "Event wrap-up: results and lessons"],
] as const;

export const standardEventTemplate: EventTemplate = {
  id: "seed-template-standard-event",
  nameEn: "Standard event",
  nameAr: "فعالية قياسية",
  description: null,
  items: standardEventRows.map(([offsetDays, title], index) => ({
    id: `seed-template-item-${String(index + 1).padStart(2, "0")}`,
    offsetDays,
    title,
    checklist: [],
  })),
};
