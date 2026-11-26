import { createTranslator } from "next-intl";
import type { z } from "zod";

import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import brand from "../../../public/icons/source.json";
import type {
  DigestContent,
  DigestItem,
  DigestSection,
} from "../../lib/digest";
import { mailSignInPath } from "../../lib/mail-links";
import type { failureSummaryDataSchema } from "../../lib/notifications";
import type { Locale } from "../../lib/preferences";
import { calendarDateToStorage } from "../../lib/time";

export type RenderedEmail = { subject: string; text: string; html: string };
type EmailOptions = { locale: Locale; appOrigin: string };

// Outlook needs literal inline colors. The published icon metadata resolves
// these same design tokens for the web app manifest.
const {
  backgroundColor: paper,
  darkBackgroundColor: ink,
  themeColor: action,
} = brand.colors;
const messages = { en, ar };
const width = 560;

const htmlCharacters: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => htmlCharacters[character]);
}

function taskTitle(value: string): string {
  // Keep one semantic line and contain any user-provided direction controls.
  return value
    .replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function applicationOrigin(value: string): URL {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && local)) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Invalid application origin for email links.");
  }
  return url;
}

function itemLink(origin: URL, kind: DigestSection["kind"], item: DigestItem) {
  const target =
    kind === "requests"
      ? `/inbox?${new URLSearchParams({ tab: "received", task: item.id })}`
      : `/tasks/${encodeURIComponent(item.id)}`;
  return new URL(mailSignInPath(target), origin).href;
}

function copyFor(locale: Locale) {
  const language = messages[locale];
  const t = createTranslator({ locale, messages: language.NotificationEmail });
  const number = new Intl.NumberFormat(locale, { numberingSystem: "latn" });
  return {
    t,
    plan: language.DayPlan.title,
    brandName: language.App.brand,
    count: (value: number) => ({ count: value, number: number.format(value) }),
  };
}

function emailFrame(
  locale: Locale,
  brandName: string,
  heading: string,
  body: readonly string[],
  button: { label: string; href: string },
) {
  const rtl = locale === "ar";
  const direction = rtl ? "rtl" : "ltr";
  const align = rtl ? "right" : "left";
  const font = rtl
    ? "Tajawal, Tahoma, Arial, sans-serif"
    : "Montserrat, Arial, sans-serif";
  const line = rtl ? 1.7 : 1.55;
  const rows = body
    .map(
      (content) =>
        `<tr><td align="${align}" style="padding:8px 8px 12px;">${content}</td></tr>`,
    )
    .join("\n      ");
  return `<!doctype html>
<html lang="${locale}" dir="${direction}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(heading)}</title>
  <style>
    @media (prefers-color-scheme: dark) {
      .email-frame { background-color:${ink} !important; color:${paper} !important; }
      .email-link, .email-brand { color:${paper} !important; }
    }
  </style>
</head>
<body class="email-frame" style="margin:0;background-color:${paper};color:${ink};font-family:${font};font-size:15px;line-height:${line};">
<table class="email-frame" role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${paper}" style="width:100%;table-layout:fixed;background-color:${paper};color:${ink};">
  <tr><td align="center" style="padding:28px 16px;">
    <!--[if mso]><table role="presentation" width="${width}" border="0" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
    <table role="presentation" dir="${direction}" width="100%" border="0" cellpadding="0" cellspacing="0" style="width:100%;max-width:${width}px;table-layout:fixed;font-family:${font};font-size:15px;line-height:${line};">
      <tr><td align="${align}" style="padding:4px 8px 16px;">
        <p class="email-brand" style="margin:0 0 12px;color:${action};font-size:15px;">${escapeHtml(brandName)}</p>
        <h1 style="margin:0;font-size:24px;line-height:${rtl ? 1.7 : 1.3};">${escapeHtml(heading)}</h1>
      </td></tr>
      ${rows}
      <tr><td align="${align}" style="padding:16px 8px 8px;">
        <table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>
          <td align="center" valign="middle" bgcolor="${action}" style="background-color:${action};border-radius:8px;mso-padding-alt:10px 18px;">
            <a href="${escapeHtml(button.href)}" style="display:inline-block;padding:10px 18px;color:${paper};line-height:24px;text-decoration:none;mso-padding-alt:0;">${escapeHtml(button.label)}</a>
          </td>
        </tr></table>
      </td></tr>
    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</body>
</html>`;
}

export function renderDailyDigest({
  locale,
  appOrigin,
  date,
  sections,
  remainingCount,
}: EmailOptions & DigestContent): RenderedEmail {
  const origin = applicationOrigin(appOrigin);
  const { t, brandName, plan, count } = copyFor(locale);
  const heading = t("dailyTitle");
  const overdue = sections.find(({ kind }) => kind === "overdue")?.count ?? 0;
  const due = sections.find(({ kind }) => kind === "today")?.count ?? 0;
  const subject = [heading];
  if (overdue > 0) subject.push(t("subjectOverdue", count(overdue)));
  if (due > 0) subject.push(t("subjectToday", count(due)));
  const formattedDate = new Intl.DateTimeFormat(
    locale === "ar" ? "ar-BH" : "en-GB",
    {
      calendar: "gregory",
      numberingSystem: "latn",
      timeZone: "UTC",
      weekday: "long",
      month: "long",
      day: "numeric",
    },
  ).format(calendarDateToStorage(date));
  const groups = sections
    .filter((section) => section.count > 0)
    .map((section) => ({
      heading: t(section.kind, count(section.count)),
      items: section.items.map((item) => ({
        title: taskTitle(item.title),
        href: itemLink(origin, section.kind, item),
      })),
    }));

  const htmlSections = groups.map((group) => {
    const items = group.items.map(
      ({ title, href }) =>
        `<li style="margin:0;padding:0;"><a class="email-link" href="${escapeHtml(href)}" style="display:block;padding:11px 0;color:${action};word-wrap:break-word;overflow-wrap:anywhere;"><bdi dir="auto">${escapeHtml(title)}</bdi></a></li>`,
    );
    const list = items.length
      ? `\n          <ul role="list" style="list-style:none;margin:0;padding:0;">\n            ${items.join("\n            ")}\n          </ul>`
      : "";
    return `<h2 style="margin:0;font-size:17px;">${escapeHtml(group.heading)}</h2>${list}`;
  });
  const textSections = groups.map((group) =>
    [
      group.heading,
      ...group.items.map(({ title, href }) => `\u2068${title}\u2069\n${href}`),
    ].join("\n"),
  );
  if (remainingCount > 0) {
    const label = t("more", count(remainingCount));
    htmlSections.push(
      `<a class="email-link" href="${escapeHtml(origin.href)}" style="display:block;padding:11px 0;color:${action};">${escapeHtml(label)}</a>`,
    );
    textSections.push(`${label}\n${origin.href}`);
  }
  const html = emailFrame(
    locale,
    brandName,
    heading,
    [`<p style="margin:0;">${escapeHtml(formattedDate)}</p>`, ...htmlSections],
    { label: plan, href: origin.href },
  );
  return {
    subject: subject.join(" · "),
    html,
    text: [
      brandName,
      `${heading}\n${formattedDate}`,
      ...textSections,
      `${plan}\n${origin.href}`,
    ].join("\n\n"),
  };
}

export function renderTestEmail({
  locale,
  appOrigin,
}: EmailOptions): RenderedEmail {
  const origin = applicationOrigin(appOrigin);
  const { t, brandName } = copyFor(locale);
  const heading = t("testTitle");
  const body = t("testBody");
  const label = t("openApp");
  return {
    subject: t("testSubject"),
    text: [brandName, heading, body, `${label}\n${origin.href}`].join("\n\n"),
    html: emailFrame(
      locale,
      brandName,
      heading,
      [`<p style="margin:0;">${escapeHtml(body)}</p>`],
      { label, href: origin.href },
    ),
  };
}

export function renderFailureSummaryEmail({
  locale,
  appOrigin,
  date,
  failedRuns,
  affectedJobs,
}: EmailOptions & z.infer<typeof failureSummaryDataSchema>): RenderedEmail {
  const origin = applicationOrigin(appOrigin);
  const { t, brandName } = copyFor(locale);
  const subject = t("failureSubject");
  const number = new Intl.NumberFormat(locale, { numberingSystem: "latn" });
  const formattedDate = new Intl.DateTimeFormat(locale, {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: "UTC",
    dateStyle: "long",
  }).format(calendarDateToStorage(date));
  const body = t("failureBody", {
    date: formattedDate,
    runs: locale === "ar" ? number.format(failedRuns) : failedRuns,
    jobs: locale === "ar" ? number.format(affectedJobs) : affectedJobs,
  });
  const label = t("openApp");
  return {
    subject,
    text: [brandName, subject, body, `${label}\n${origin.href}`].join("\n\n"),
    html: emailFrame(
      locale,
      brandName,
      subject,
      [`<p style="margin:0;">${escapeHtml(body)}</p>`],
      { label, href: origin.href },
    ),
  };
}
