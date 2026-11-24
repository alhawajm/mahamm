const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuthEnvironment {
  secret?: string;
  testMode: boolean;
  personal?: PersonalAccessEnvironment;
  microsoft?: {
    issuer: string;
    tenantId: string;
    clientId: string;
    clientSecret: string;
    adminEmails: ReadonlySet<string>;
    adminOids: ReadonlySet<string>;
  };
}

export interface PersonalAccessEnvironment {
  origin: string;
  rpId: string;
  secret: string;
}

function personalAccessEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  secret: string | undefined,
): PersonalAccessEnvironment | undefined {
  if (env.AUTH_PERSONAL_INVITES !== "1") return;
  const url = URL.parse(env.AUTH_URL?.trim() ?? "");
  const local = env.NODE_ENV !== "production" && url?.hostname === "localhost";
  if (
    !secret ||
    !url ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Personal sign-in requires a configured secure app origin and AUTH_SECRET.",
    );
  return { origin: url.origin, rpId: url.hostname, secret };
}

/** Configuration parsing never prints credentials or silently uses /common. */
export function readAuthEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): AuthEnvironment {
  const testMode = env.AUTH_TEST_MODE === "1" && env.NODE_ENV !== "production";
  const secret = env.AUTH_SECRET?.trim() || undefined;
  const personal = personalAccessEnvironment(env, secret);
  const common = { secret, testMode, ...(personal && { personal }) };
  if (testMode && !secret)
    throw new Error("A local AUTH_SECRET is required for test sign-in.");
  const clientId = env.AUTH_MICROSOFT_ENTRA_ID_ID?.trim();
  const clientSecret = env.AUTH_MICROSOFT_ENTRA_ID_SECRET?.trim();
  const issuer = env.AUTH_MICROSOFT_ENTRA_ID_ISSUER?.trim();
  if (!clientId && !clientSecret && !issuer) return common;
  if (!clientId || !clientSecret || !issuer)
    throw new Error("Microsoft sign-in configuration is incomplete.");
  if (!secret)
    throw new Error("AUTH_SECRET is required for Microsoft sign-in.");

  const parsed = new URL(issuer);
  const match = /^\/([0-9a-f-]+)\/v2\.0$/i.exec(parsed.pathname);
  if (
    parsed.origin !== "https://login.microsoftonline.com" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    !match ||
    !uuid.test(match[1])
  )
    throw new Error(
      "Microsoft sign-in requires a concrete company tenant issuer.",
    );
  const tenantId = match[1].toLowerCase();
  const list = (value: string | undefined) =>
    new Set(
      (value ?? "")
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean),
    );
  const adminEmails = list(env.ADMIN_EMAILS);
  const adminOids = list(env.ADMIN_MICROSOFT_OIDS);
  if ([...adminOids].some((oid) => !uuid.test(oid)))
    throw new Error("Admin bootstrap requires valid Microsoft object IDs.");
  if (Boolean(adminEmails.size) !== Boolean(adminOids.size))
    throw new Error(
      "Admin bootstrap requires both emails and Microsoft object IDs.",
    );
  return {
    ...common,
    microsoft: {
      issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
      tenantId,
      clientId,
      clientSecret,
      adminEmails,
      adminOids,
    },
  };
}
