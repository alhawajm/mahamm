import { describe, expect, test } from "vitest";
import {
  adminDepartmentInputSchema,
  adminSettingsSchema,
  adminUserUpdateSchema,
} from "../../src/lib/admin-settings";

describe("admin settings input and response contracts", () => {
  test("accepts typed changes, including deactivate and clear department", () => {
    expect(
      adminUserUpdateSchema.parse({
        role: "MANAGER",
        active: false,
        departmentId: null,
      }),
    ).toEqual({ role: "MANAGER", active: false, departmentId: null });
    expect(
      adminUserUpdateSchema.parse({ departmentId: "test-department" }),
    ).toEqual({
      departmentId: "test-department",
    });
  });

  test.each([
    {},
    { role: undefined },
    { role: "OWNER" },
    { active: "false" },
    { departmentId: "   " },
    { departmentId: "bad\u0000id" },
    { role: "MEMBER", microsoftOid: "forged" },
    { active: false, email: "other@example.invalid" },
  ])("rejects unsafe or empty user updates", (input) => {
    expect(adminUserUpdateSchema.safeParse(input).success).toBe(false);
  });

  test("takes two short plain bilingual department labels", () => {
    expect(
      adminDepartmentInputSchema.parse({
        nameEn: " Arts & Media ",
        nameAr: " الإعلام ",
      }),
    ).toEqual({ nameEn: "Arts & Media", nameAr: "الإعلام" });
    for (const input of [
      { nameEn: "Arts", nameAr: " " },
      { nameEn: "---", nameAr: "الإعلام" },
      { nameEn: "Arts\nMedia", nameAr: "الإعلام" },
      { nameEn: "a".repeat(101), nameAr: "الإعلام" },
      { nameEn: "Arts", nameAr: "الإعلام", slug: "forged" },
    ]) {
      expect(adminDepartmentInputSchema.safeParse(input).success).toBe(false);
    }
  });

  test("rejects extra identity data in the response", () => {
    const account = {
      id: "staff-id",
      email: "staff@example.invalid",
      nameEn: "Staff member",
      nameAr: null,
      role: "MEMBER",
      active: true,
      departmentId: null,
    };
    expect(
      adminSettingsSchema.parse({ users: [account], departments: [] }),
    ).toEqual({
      users: [account],
      departments: [],
    });
    expect(
      adminSettingsSchema.safeParse({
        users: [{ ...account, microsoftOid: "test-oid" }],
        departments: [],
      }).success,
    ).toBe(false);
  });
});
