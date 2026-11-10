import { getRequestConfig } from "next-intl/server";
import { getPresentation } from "../server/presentation";

export default getRequestConfig(async () => {
  const {
    preferences: { locale },
  } = await getPresentation();

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
