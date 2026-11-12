import { createTranslator } from "next-intl";
import { describe, expect, test } from "vitest";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

const keys = [
  "openTasks",
  "morePeople",
  "reason.OVERDUE",
  "reason.BLOCKED",
  "reason.ESCALATED",
] as const;
const counts = [0, 1, 2, 3, 11, 101] as const;
function translator(locale: "en" | "ar") {
  return createTranslator({
    locale,
    messages: locale === "ar" ? ar : en,
    namespace: "Projects",
    onError(error) {
      throw error;
    },
  });
}

describe("project count copy through the production ICU translator", () => {
  test.each(["en", "ar"] as const)(
    "%s messages compile every count category with Western digits",
    (locale) => {
      const t = translator(locale);
      for (const key of keys)
        for (const count of counts) {
          const output = t(key, { count });
          expect(output.trim(), `${locale} ${key} ${count}`).not.toBe("");
          expect(output).not.toContain("Projects.");
          expect(output).not.toMatch(/[{}٠-٩۰-۹]/u);
          if (count >= 3) expect(output).toContain(String(count));
        }
    },
  );

  const forms = [
    {
      count: 0,
      task: "لا توجد مهام",
      adjective: "متأخرة",
      blocked: "متوقفة",
      people: "لا يوجد أشخاص آخرون",
    },
    {
      count: 1,
      task: "مهمة",
      adjective: "متأخرة",
      blocked: "متوقفة",
      people: "شخص آخر",
    },
    {
      count: 2,
      task: "مهمتان",
      adjective: "متأخرتان",
      blocked: "متوقفتان",
      people: "شخصان آخران",
    },
    {
      count: 3,
      task: "3 مهام",
      adjective: "متأخرة",
      blocked: "متوقفة",
      people: "3 أشخاص آخرون",
    },
    {
      count: 11,
      task: "11 مهمة",
      adjective: "متأخرة",
      blocked: "متوقفة",
      people: "11 شخصًا آخر",
    },
    {
      count: 101,
      task: "101 مهمة",
      adjective: "متأخرة",
      blocked: "متوقفة",
      people: "101 شخص آخر",
    },
  ];
  test.each(forms)(
    "Arabic count $count has the corresponding noun and adjective agreement",
    (form) => {
      const t = translator("ar");
      expect(t("openTasks", form)).toContain(form.task);
      expect(t("openTasks", form)).toContain(
        form.count === 2 ? "مفتوحتان" : "مفتوحة",
      );
      expect(t("morePeople", form)).toBe(form.people);
      for (const key of ["reason.OVERDUE", "reason.ESCALATED"] as const) {
        const output = t(key, form);
        expect(output).toContain(form.task);
        expect(output).toContain(form.adjective);
      }
      expect(t("reason.BLOCKED", form)).toContain(form.task);
      expect(t("reason.BLOCKED", form)).toContain(form.blocked);
    },
  );
  test("English avatar overflow uses singular for one additional person", () => {
    const t = translator("en");
    expect(t("morePeople", { count: 1 })).toBe("One more person");
    expect(t("morePeople", { count: 2 })).toBe("2 more people");
  });
});
