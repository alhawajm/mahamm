import { describe, expect, test, vi } from "vitest";
import { fixedClock } from "../../src/lib/clock";
import {
  createGraphMailer,
  type MailMessage,
} from "../../src/server/notify/graph-mailer";

const environment = {
  GRAPH_TENANT_ID: "12345678-1234-1234-1234-123456789012",
  GRAPH_CLIENT_ID: "12345678-4321-1234-1234-123456789012",
  GRAPH_CLIENT_SECRET: "fixture-app-secret",
  MAIL_SENDER: "tasks+mailer@raedat.example",
};
const clock = fixedClock(new Date("2026-10-28T07:00:00.000Z"));
const message: MailMessage = {
  to: "admin@raedat.example",
  subject: "Your day · 2 overdue",
  text: "Plan your day\nTwo overdue tasks",
  html: '<html lang="en"><p>Plan your day</p></html>',
};
const graphRequest =
  "https://graph.microsoft.com/v1.0/users/tasks%2Bmailer%40raedat.example/sendMail";

describe("Graph mailer configuration", () => {
  test("requires a complete app identity and exactly one SMTP sender", () => {
    expect(createGraphMailer({})).toBeNull();
    for (const changes of [
      { GRAPH_TENANT_ID: "common" },
      { GRAPH_CLIENT_ID: "invalid-client-id" },
      { GRAPH_CLIENT_SECRET: " " },
      { MAIL_SENDER: "tasks@example.com\r\nBcc: other@example.com" },
      { MAIL_SENDER: "tasks@example.com,other@example.com" },
    ]) {
      expect(createGraphMailer({ ...environment, ...changes })).toBeNull();
    }
  });
});

describe("Graph MIME delivery", () => {
  test.each([
    message,
    {
      ...message,
      subject:
        "يومك اليوم · " + "راجع طلباتك ومهامك اليوم ".repeat(4).trimEnd(),
      text: "خطّط ليومك\nيومك في مهام",
      html: '<html lang="ar" dir="rtl"><p>خطّط ليومك</p></html>',
    },
  ])("encodes both UTF-8 alternatives and a folded subject", async (mail) => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 202 }));
    const acquireToken = vi.fn().mockResolvedValue("fixture-app-token");
    const mailer = createGraphMailer(environment, {
      fetch: send,
      acquireToken,
      clock,
    })!;
    await expect(mailer.send(mail)).resolves.toEqual({ status: "accepted" });
    expect(acquireToken).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    const [url, options] = send.mock.calls[0];
    expect(url).toBe(graphRequest);
    expect(options).toMatchObject({
      method: "POST",
      headers: {
        Authorization: "Bearer fixture-app-token",
        "Content-Type": "text/plain",
      },
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    const mime = Buffer.from(options?.body as string, "base64").toString(
      "utf8",
    );
    const [headers, ...parts] = mime.split(
      /\r\n--mahamm-[a-f0-9-]+(?:--)?\r\n/,
    );
    expect(headers).toContain(`From: <${environment.MAIL_SENDER}>\r\n`);
    expect(headers).toContain(`To: <${mail.to}>\r\n`);
    expect(headers).toContain("Date: Wed, 28 Oct 2026 07:00:00 +0000\r\n");
    expect(headers).toContain("MIME-Version: 1.0\r\n");
    expect(headers).toContain(
      'Content-Type: multipart/alternative;\r\n boundary="mahamm-',
    );
    const subject = headers.match(/^Subject: (.+(?:\r\n .+)*)/m)?.[1] ?? "";
    const decoded = [...subject.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g)]
      .map(([word, encoded]) => {
        expect(word.length).toBeLessThanOrEqual(75);
        return Buffer.from(encoded, "base64").toString("utf8");
      })
      .join("");
    expect(decoded).toBe(mail.subject);
    if (mail !== message) expect(subject).toContain("\r\n ");
    for (const [index, type, content] of [
      [0, "text/plain", mail.text.replaceAll("\n", "\r\n")],
      [1, "text/html", mail.html],
    ] as const) {
      const [partHeaders, base64] = parts[index].split("\r\n\r\n");
      expect(partHeaders).toBe(
        `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64`,
      );
      expect(base64.split("\r\n").every((line) => line.length <= 76)).toBe(
        true,
      );
      expect(Buffer.from(base64, "base64").toString("utf8")).toBe(content);
    }
  });

  test("rejects malformed input before requesting a token", async () => {
    const acquireToken = vi.fn().mockResolvedValue("fixture-app-token");
    const send = vi.fn<typeof fetch>();
    const mailer = createGraphMailer(environment, {
      fetch: send,
      acquireToken,
      clock,
    })!;
    for (const change of [
      { to: "admin@raedat.example\r\nBcc: other@example.com" },
      { subject: "MIME\nReply-To: other@example.com" },
      { subject: " " },
      { text: "" },
      { html: "" },
    ]) {
      await expect(mailer.send({ ...message, ...change })).resolves.toEqual({
        status: "rejected",
        code: "INVALID_MESSAGE",
      });
    }
    expect(acquireToken).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("Graph acknowledgement", () => {
  test.each([400, 401, 403, 404, 413, 415])(
    "a definite %i rejection returns only a stable code and sends once",
    async (status) => {
      const send = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("synthetic email content", { status }));
      const mailer = createGraphMailer(environment, {
        fetch: send,
        acquireToken: async () => "fixture-app-token",
        clock,
      })!;
      await expect(mailer.send(message)).resolves.toEqual({
        status: "rejected",
        code: "PROVIDER_REJECTED",
      });
      expect(send).toHaveBeenCalledOnce();
    },
  );

  test.each([200, 204, 307, 408, 500, 502, 503, 504])(
    "treats %i as indeterminate without internally retrying",
    async (status) => {
      const send = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status }));
      const mailer = createGraphMailer(environment, {
        fetch: send,
        acquireToken: async () => "fixture-app-token",
        clock,
      })!;
      await expect(mailer.send(message)).resolves.toEqual({
        status: "unknown",
        code: "ACCEPTANCE_UNKNOWN",
      });
      expect(send).toHaveBeenCalledOnce();
    },
  );

  test.each([
    [{ "Retry-After": "60" }, { retryAfterMs: 60_000 }],
    [{ "Retry-After": "99999999999" }, { retryAfterMs: 86_400_000 }],
    [
      { "Retry-After": "Wed, 28 Oct 2026 07:02:00 GMT" },
      { retryAfterMs: 120_000 },
    ],
    [
      {
        Date: "Wed, 28 Oct 2026 07:01:55 GMT",
        "Retry-After": "Wed, 28 Oct 2026 07:02:00 GMT",
      },
      { retryAfterMs: 5_000 },
    ],
    [{ "Retry-After": "invalid" }, {}],
    [{}, {}],
  ])(
    "uses valid Microsoft throttle guidance at the caller",
    async (headers, extra) => {
      const send = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(null, { status: 429, headers: headers as HeadersInit }),
        );
      const mailer = createGraphMailer(environment, {
        fetch: send,
        acquireToken: async () => "fixture-app-token",
        clock,
      })!;
      await expect(mailer.send(message)).resolves.toEqual({
        status: "retryable",
        code: "THROTTLED",
        ...extra,
      });
      expect(send).toHaveBeenCalledOnce();
    },
  );

  test("does not retry a lost response and makes no send when a token is unavailable", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException("fixture timeout", "TimeoutError"));
    const acquireToken = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(
        new Error("fixture credentials must never appear in the outcome"),
      )
      .mockResolvedValueOnce("fixture-app-token");
    const mailer = createGraphMailer(environment, {
      fetch: send,
      acquireToken,
      clock,
    })!;
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(mailer.send(message)).resolves.toEqual({
        status: "retryable",
        code: "TOKEN_UNAVAILABLE",
      });
    }
    expect(send).not.toHaveBeenCalled();
    await expect(mailer.send(message)).resolves.toEqual({
      status: "unknown",
      code: "ACCEPTANCE_UNKNOWN",
    });
    expect(send).toHaveBeenCalledOnce();
  });
});

test("uses real MSAL client credentials on the configured tenant with bounded mock requests", async () => {
  const authority = `https://login.microsoftonline.com/${environment.GRAPH_TENANT_ID}`;
  const tokenEndpoint = `${authority}/oauth2/v2.0/token`;
  const fetcher = vi.fn<typeof fetch>(async (input, options) => {
    const url = new URL(String(input));
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(options?.redirect).toBe("error");
    if (url.origin + url.pathname === tokenEndpoint) {
      expect(options?.method).toBe("POST");
      const token = new URLSearchParams(String(options?.body));
      expect(token.get("client_id")).toBe(environment.GRAPH_CLIENT_ID);
      expect(token.get("client_secret")).toBe(environment.GRAPH_CLIENT_SECRET);
      expect(token.get("grant_type")).toBe("client_credentials");
      expect(token.get("scope")).toContain(
        "https://graph.microsoft.com/.default",
      );
      return Response.json({
        token_type: "Bearer",
        access_token: "fixture-app-token",
        expires_in: 3600,
      });
    }
    expect(url.href).toBe(graphRequest);
    expect(new Headers(options?.headers).get("Authorization")).toBe(
      "Bearer fixture-app-token",
    );
    return new Response(null, { status: 202 });
  });
  const mailer = createGraphMailer(environment, { fetch: fetcher, clock })!;
  const outcomes = [await mailer.send(message), await mailer.send(message)];
  expect(
    fetcher.mock.calls.map(([input]) => {
      const url = new URL(String(input));
      return url.origin + url.pathname;
    }),
  ).toEqual([tokenEndpoint, graphRequest, graphRequest]);
  expect(outcomes).toEqual([{ status: "accepted" }, { status: "accepted" }]);
});
