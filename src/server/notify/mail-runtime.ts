import { createGraphMailer, type Mailer } from "./graph-mailer";

export interface MailRuntime {
  appOrigin: string;
  mailer: Mailer;
}

export function getMailRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
): MailRuntime | null {
  if (env.AUTH_TEST_MODE === "1" || !env.AUTH_URL?.trim()) return null;
  try {
    const url = new URL(env.AUTH_URL.trim());
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (url.protocol !== "https:" &&
        !(
          url.protocol === "http:" &&
          loopback &&
          env.NODE_ENV !== "production"
        )) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null;
    const mailer = createGraphMailer(env);
    return mailer ? { appOrigin: url.origin, mailer } : null;
  } catch {
    return null;
  }
}
