import "server-only";
import type { Locale } from "../lib/preferences";

async function getPublicMessages(locale: Locale) {
  const {
    default: { App, Pages, PersonalAccess, Preferences, SignIn },
  } =
    locale === "ar"
      ? await import("../../messages/ar.json")
      : await import("../../messages/en.json");

  // Entry screens and shared route feedback can render without a session.
  return {
    App,
    PersonalAccess,
    Preferences,
    SignIn,
    Pages: {
      back: Pages.back,
      retry: Pages.retry,
      errorTitle: Pages.errorTitle,
      errorDescription: Pages.errorDescription,
      forbiddenTitle: Pages.forbiddenTitle,
      forbiddenDescription: Pages.forbiddenDescription,
      notFoundTitle: Pages.notFoundTitle,
      notFoundDescription: Pages.notFoundDescription,
    },
  };
}

export async function getPublicCatalogs() {
  const [en, ar] = await Promise.all([
    getPublicMessages("en"),
    getPublicMessages("ar"),
  ]);
  return { en, ar };
}
