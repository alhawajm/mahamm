import { z } from "zod";
import { taskIdentifierSchema } from "./tasks";

export const adminSettingsActorHeader = "x-mahamm-admin-actor";
export const adminRoleSchema = z.enum([
  "MEMBER",
  "MANAGER",
  "EXECUTIVE",
  "ADMIN",
]);

const departmentName = z
  .string()
  .trim()
  .normalize()
  .min(1)
  .max(100)
  .refine((value) => !/\p{Cc}/u.test(value) && /[\p{L}\p{N}]/u.test(value));

export const adminDepartmentInputSchema = z.strictObject({
  nameEn: departmentName,
  nameAr: departmentName,
});

export const adminUserUpdateSchema = z
  .strictObject({
    role: adminRoleSchema.optional(),
    active: z.boolean().optional(),
    departmentId: taskIdentifierSchema.nullable().optional(),
  })
  .refine(
    ({ role, active, departmentId }) =>
      role !== undefined || active !== undefined || departmentId !== undefined,
  );

export const adminSettingsSchema = z.strictObject({
  users: z.array(
    z.strictObject({
      id: taskIdentifierSchema,
      email: z.string(),
      nameEn: z.string(),
      nameAr: z.string().nullable(),
      role: adminRoleSchema,
      active: z.boolean(),
      departmentId: taskIdentifierSchema.nullable(),
    }),
  ),
  departments: z.array(
    z.strictObject({
      id: taskIdentifierSchema,
      nameEn: z.string(),
      nameAr: z.string(),
    }),
  ),
});

export type AdminSettings = z.infer<typeof adminSettingsSchema>;
export type AdminUserUpdate = z.infer<typeof adminUserUpdateSchema>;
export type AdminDepartmentInput = z.infer<typeof adminDepartmentInputSchema>;
