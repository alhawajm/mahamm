import { randomUUID } from "node:crypto";
import {
  ConfidentialClientApplication,
  type INetworkModule,
  type NetworkRequestOptions,
  type NetworkResponse,
} from "@azure/msal-node";
import { z } from "zod";
import { systemClock, type Clock } from "../../lib/clock";

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export type MailSendResult =
  | { readonly status: "accepted" }
  | {
      readonly status: "retryable";
      readonly code: "TOKEN_UNAVAILABLE" | "THROTTLED";
      readonly retryAfterMs?: number;
    }
  | {
      readonly status: "rejected";
      readonly code: "INVALID_MESSAGE" | "PROVIDER_REJECTED";
    }
  | { readonly status: "unknown"; readonly code: "ACCEPTANCE_UNKNOWN" };

export interface Mailer {
  send(message: MailMessage): Promise<MailSendResult>;
}

type Environment = Readonly<Record<string, string | undefined>>;
type Dependencies = {
  fetch?: typeof fetch;
  acquireToken?: () => Promise<string | null>;
  clock?: Clock;
};

const crlf = "\r\n";
const requestTimeoutMs = 10_000;
const maxRetryAfterMs = 86_400_000;
const graphRejections = new Set([
  400, 401, 403, 404, 405, 410, 411, 413, 414, 415, 422,
]);
const address = z.email().max(254);
const guid = z.guid();

function tokenClient(
  tenant: string,
  clientId: string,
  clientSecret: string,
  fetcher: typeof fetch,
) {
  async function request<T>(
    method: "GET" | "POST",
    url: string,
    options?: NetworkRequestOptions,
    timeout?: number,
  ): Promise<NetworkResponse<T>> {
    const response = await fetcher(url, {
      method,
      headers: options?.headers,
      body: options?.body,
      redirect: "error",
      signal: AbortSignal.timeout(
        timeout && timeout > 0
          ? Math.min(timeout, requestTimeoutMs)
          : requestTimeoutMs,
      ),
    });
    return {
      body: (await response.json()) as T,
      headers: Object.fromEntries(response.headers),
      status: response.status,
    };
  }
  const networkClient: INetworkModule = {
    sendGetRequestAsync: (url, options, timeout) =>
      request("GET", url, options, timeout),
    sendPostRequestAsync: (url, options) => request("POST", url, options),
  };
  return new ConfidentialClientApplication({
    auth: {
      clientId,
      clientSecret,
      authority: `https://login.microsoftonline.com/${tenant}`,
    },
    system: {
      disableInternalRetries: true,
      loggerOptions: { piiLoggingEnabled: false, loggerCallback: () => {} },
      networkClient,
    },
  });
}

/** Encode each whole UTF-8 code point in folded RFC 2047 words. */
function encodeSubject(value: string) {
  const words: string[] = [];
  let bytes = 0;
  let word = "";
  for (const point of value) {
    const width = Buffer.byteLength(point);
    if (bytes + width > 42) {
      words.push(word);
      word = "";
      bytes = 0;
    }
    word += point;
    bytes += width;
  }
  words.push(word);
  return words
    .map((text) => `=?UTF-8?B?${Buffer.from(text).toString("base64")}?=`)
    .join(`${crlf} `);
}

function mimePart(contentType: "text/plain" | "text/html", body: string) {
  const canonical = body.replace(/\r\n|\r|\n/g, crlf);
  const encoded = Buffer.from(canonical).toString("base64");
  return [
    `Content-Type: ${contentType}; charset=UTF-8`,
    "Content-Transfer-Encoding: base64",
    "",
    ...(encoded.match(/.{1,76}/g) ?? []),
  ];
}

function encodeMime(sender: string, mail: MailMessage, sentAt: Date) {
  const id = randomUUID();
  const boundary = `mahamm-${id}`;
  const domain = sender.slice(sender.lastIndexOf("@") + 1);
  const mime = [
    `From: <${sender}>`,
    `To: <${mail.to}>`,
    `Date: ${sentAt.toUTCString().replace(/ GMT$/, " +0000")}`,
    `Message-ID: <${id}@${domain}>`,
    `Subject: ${encodeSubject(mail.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: multipart/alternative;",
    ` boundary="${boundary}"`,
    "",
    `--${boundary}`,
    ...mimePart("text/plain", mail.text),
    `--${boundary}`,
    ...mimePart("text/html", mail.html),
    `--${boundary}--`,
    "",
  ].join(crlf);
  return Buffer.from(mime).toString("base64");
}

function retryAfterMilliseconds(
  headers: Headers,
  clock: Clock,
): number | undefined {
  const value = headers.get("retry-after");
  if (!value) return undefined;
  if (/^\d+$/.test(value))
    return Math.min(Number(value) * 1000, maxRetryAfterMs);

  const target = Date.parse(value);
  if (!Number.isFinite(target)) return undefined;
  const providerDate = Date.parse(headers.get("date") ?? "");
  const now = Number.isFinite(providerDate)
    ? providerDate
    : clock.now().getTime();
  return Math.min(Math.max(0, target - now), maxRetryAfterMs);
}

/** The sender is fixed by deployment configuration and scoped independently in Exchange. */
export function createGraphMailer(
  environment: Environment = process.env,
  dependencies: Dependencies = {},
): Mailer | null {
  const tenant = guid.safeParse(environment.GRAPH_TENANT_ID?.trim());
  const clientId = guid.safeParse(environment.GRAPH_CLIENT_ID?.trim());
  const clientSecret = environment.GRAPH_CLIENT_SECRET?.trim();
  const sender = address.safeParse(environment.MAIL_SENDER?.trim());
  if (!tenant.success || !clientId.success || !clientSecret || !sender.success)
    return null;

  const fetcher = dependencies.fetch ?? fetch;
  const clock = dependencies.clock ?? systemClock;
  const endpoint = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender.data)}/sendMail`;
  const client = dependencies.acquireToken
    ? null
    : tokenClient(tenant.data, clientId.data, clientSecret, fetcher);
  const acquireToken =
    dependencies.acquireToken ??
    (async () => {
      const result = await client?.acquireTokenByClientCredential({
        scopes: ["https://graph.microsoft.com/.default"],
      });
      return result?.accessToken ?? null;
    });

  return {
    async send(mail) {
      if (
        !address.safeParse(mail.to).success ||
        !mail.subject.trim() ||
        /[\r\n\0]/.test(mail.subject) ||
        !mail.text.trim() ||
        !mail.html.trim()
      )
        return { status: "rejected", code: "INVALID_MESSAGE" };

      const sentAt = clock.now();
      if (!Number.isFinite(sentAt.getTime())) {
        return { status: "rejected", code: "INVALID_MESSAGE" };
      }
      const body = encodeMime(sender.data, mail, sentAt);
      let token: string | null;
      try {
        token = await acquireToken();
      } catch {
        return { status: "retryable", code: "TOKEN_UNAVAILABLE" };
      }
      if (!token?.trim())
        return { status: "retryable", code: "TOKEN_UNAVAILABLE" };

      try {
        const response = await fetcher(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "text/plain",
          },
          body,
          redirect: "error",
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        // Graph error bodies may include address or message content.
        void response.body?.cancel().catch(() => {});
        if (response.status === 202) return { status: "accepted" };
        if (response.status === 429) {
          const retryAfterMs = retryAfterMilliseconds(response.headers, clock);
          return retryAfterMs === undefined
            ? { status: "retryable", code: "THROTTLED" }
            : { status: "retryable", code: "THROTTLED", retryAfterMs };
        }
        if (graphRejections.has(response.status))
          return { status: "rejected", code: "PROVIDER_REJECTED" };
      } catch {
        // A timeout or connection error after POST leaves acceptance uncertain.
      }
      return { status: "unknown", code: "ACCEPTANCE_UNKNOWN" };
    },
  };
}
