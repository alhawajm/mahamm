import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

/** Presentation headers only; authentication and permissions stay in services. */
export function proxy(request: NextRequest) {
  const nonce = randomBytes(24).toString("base64");
  const development = process.env.NODE_ENV === "development";
  const https =
    request.nextUrl.protocol === "https:" ||
    request.headers.get("x-forwarded-proto")?.split(",")[0].trim() === "https";
  const worker = request.nextUrl.pathname === "/sw.js";
  const policy = [
    "default-src 'self'",
    worker
      ? "script-src 'self'"
      : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    "worker-src 'self'",
    // Radix positioning/scroll locking and token-driven React styles need inline CSS.
    // Inline scripts still require the unpredictable request nonce.
    "style-src 'self' 'unsafe-inline'",
    `connect-src 'self'${development ? " ws: wss:" : ""}`,
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(process.env.NODE_ENV === "production" && https
      ? ["upgrade-insecure-requests"]
      : []),
  ].join("; ");
  const requestHeaders = new Headers(request.headers);
  // Always replace incoming values; a caller cannot choose the trusted nonce.
  requestHeaders.set("x-nonce", nonce);
  // Next extracts this nonce for its own framework and streamed inline scripts.
  requestHeaders.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", "DENY");
  if (process.env.NODE_ENV === "production" && https) {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  }
  return response;
}

export const config = {
  // The binary upload endpoint supplies its own headers and reads the body directly.
  matcher: [
    "/((?!_next/static|_next/image|brand/|fonts/|icons/|favicon.ico|manifest.webmanifest|api/tasks/[^/]+/attachments/?$).*)",
  ],
};
