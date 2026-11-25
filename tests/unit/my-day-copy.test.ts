import { createTranslator } from "next-intl";
import { expect, test } from "vitest";
import ar from "../../messages/ar.json";

test.each([3, 11, 101])(
  "Arabic My Day renders %s with Western digits even when the locale defaults to Arabic-Indic digits",
  (count) => {
    const t = createTranslator({
      locale: "ar-u-nu-arab",
      messages: ar,
      onError(error) {
        throw error;
      },
    });
    const labels = [
      t("MyDay.done", { count }),
      t("MyDay.rollover", { count }),
      t("MyDay.late", { days: count }),
      t("MyDay.calendarDay", { date: "الأربعاء", count }),
      t("DayPlan.remaining", { count }),
      t("DayPlan.planned", { count }),
    ];
    for (const label of labels) {
      expect(label).toContain(String(count));
      expect(label).not.toMatch(/[٠-٩۰-۹]/u);
    }
  },
);
