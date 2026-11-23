import { describe, expect, it } from "vitest";

import type { DigestContent } from "../../src/lib/digest";
import {
  renderDailyDigest,
  renderTestEmail,
} from "../../src/server/notify/email-templates";

const appOrigin = "https://mahamm.example.test";
const sample: DigestContent = {
  date: "2026-11-22",
  remainingCount: 4,
  sections: [
    {
      kind: "requests",
      count: 2,
      items: [
        { id: "request-lists", title: "Confirm the guest list" },
        { id: "request-room", title: "تأكيد حجز القاعة" },
      ],
    },
    {
      kind: "review",
      count: 1,
      items: [{ id: "speaker-review", title: "Review the speaker brief" }],
    },
    {
      kind: "overdue",
      count: 2,
      items: [
        { id: "price-check", title: "راجِع سعر القاعة B" },
        { id: "follow-up", title: "Send the sponsor follow-up" },
      ],
    },
    {
      kind: "today",
      count: 3,
      items: [
        { id: "venue", title: "Approve the venue map" },
        { id: "checkin", title: "مراجعة خطة التسجيل" },
        { id: "slides", title: "Share the opening slides" },
      ],
    },
    {
      kind: "rollovers",
      count: 6,
      items: [
        { id: "inventory", title: "Update the event inventory" },
        { id: "reminder-draft", title: "مسوّدة رسالة التذكير" },
      ],
    },
  ],
};

describe("daily digest email", () => {
  it.each(["en", "ar"] as const)(
    "renders the full %s digest in HTML and text",
    (locale) => {
      const { html, ...plaintext } = renderDailyDigest({
        ...sample,
        locale,
        appOrigin,
      });
      expect(html).toMatchSnapshot(`${locale} HTML`);
      expect(plaintext).toMatchSnapshot(`${locale} subject and plain text`);
      expect(html.match(/<bdi dir="auto">/g)).toHaveLength(10);
      const requestLink = `${appOrigin}/sign-in?returnTo=%2Finbox%3Ftab%3Dreceived%26task%3Drequest-lists`;
      const reviewLink = `${appOrigin}/sign-in?returnTo=%2Ftasks%2Fspeaker-review`;
      expect(html).toContain(`href="${requestLink}"`);
      expect(html).toContain(`href="${reviewLink}"`);
      expect(html).toContain(`href="${appOrigin}/"`);
      expect(plaintext.text).toContain(requestLink);
      expect(plaintext.text).toContain(reviewLink);
      expect(plaintext.text).not.toMatch(/[\u0660-\u0669]/u);
      expect(plaintext.subject).toBe(
        locale === "en"
          ? "Your day · 2 overdue · 3 due today"
          : "يومك · مهمتان متأخرتان · 3 مهام مستحقة اليوم",
      );
    },
  );

  it("escapes title markup and keeps malformed IDs on the sign-in page", () => {
    const unsafeTitle = `R&D <img src=x onerror="x">\nArabic \u202Ein English \u2069اسم'`;
    const id = 'pending/a?x=1&y="two"#';
    const { html, text } = renderDailyDigest({
      locale: "ar",
      appOrigin,
      date: sample.date,
      remainingCount: 0,
      sections: [
        { kind: "requests", count: 1, items: [{ id, title: unsafeTitle }] },
      ],
    });
    expect(html).not.toContain("<img");
    expect(html).toContain(
      "R&amp;D &lt;img src=x onerror=&quot;x&quot;&gt; Arabic in English اسم&#39;",
    );
    expect(html).toContain(`href="${appOrigin}/sign-in"`);
    expect(html).not.toContain("returnTo=");
    expect(text).toContain(
      `\u2068R&D <img src=x onerror="x"> Arabic in English اسم'\u2069\n${appOrigin}/sign-in`,
    );
    expect(text).not.toContain("\u202E");
    expect(text.match(/\u2069/gu)).toHaveLength(1);
  });

  it("preserves a nonempty count without an empty list and omits inapplicable sections", () => {
    const { html, subject, text } = renderDailyDigest({
      locale: "en",
      appOrigin,
      date: sample.date,
      remainingCount: 0,
      sections: [
        { kind: "requests", count: 0, items: [] },
        { kind: "rollovers", count: 2, items: [] },
      ],
    });
    expect(subject).toBe("Your day");
    expect(html).toContain("Rolled over this week (2)");
    expect(text).toContain("Rolled over this week (2)");
    expect(html).not.toContain("<ul");
    expect(html).not.toContain("New requests");
    expect(text).not.toContain("Due today");
    expect(text).not.toContain("more tasks");
  });
});

describe("admin test email", () => {
  it.each(["en", "ar"] as const)(
    "renders the %s self-test with an app link",
    (locale) => {
      const { html, subject, text } = renderTestEmail({ locale, appOrigin });
      expect(subject).toBe(
        locale === "en" ? "Mahamm test email" : "رسالة تجريبية من مهام",
      );
      expect(html).toContain(
        `lang="${locale}" dir="${locale === "ar" ? "rtl" : "ltr"}"`,
      );
      expect(html).toContain(`href="${appOrigin}/"`);
      expect(text).toContain("Outlook");
      expect(text).toContain(`${appOrigin}/`);
      expect(html).not.toContain("/tasks/");
    },
  );

  it.each([
    "javascript:alert(1)",
    "http://mahamm.example.test",
    "https://alice:secret@mahamm.example.test",
    "https://mahamm.example.test/subpath",
    "https://mahamm.example.test/?query=value",
    "https://mahamm.example.test/#fragment",
  ])("rejects non-origin and non-HTTPS destinations", (value) => {
    expect(() => renderTestEmail({ locale: "en", appOrigin: value })).toThrow(
      "Invalid application origin",
    );
  });

  it("allows local loopback for development previews", () => {
    expect(
      renderTestEmail({ locale: "en", appOrigin: "http://localhost:3000" })
        .html,
    ).toContain('href="http://localhost:3000/"');
  });
});
