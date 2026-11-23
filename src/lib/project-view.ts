import { z } from "zod";

export const projectViewSchema = z.enum(["LIST", "BOARD"]);
export const projectViewDtoSchema = z
  .object({ projectView: projectViewSchema })
  .strict();

export type ProjectView = z.infer<typeof projectViewSchema>;
export type ProjectViewDto = z.infer<typeof projectViewDtoSchema>;
