import type { NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { z } from "zod";
import authMessages from "../../../messages/en.json";
import { personalPasskeyProviderId } from "../../lib/personal-passkeys";
import type { SessionIdentity } from "./identity";
import type { AuthEnvironment } from "./environment";

export interface AuthDependencies {
  resolveMicrosoft(profile: unknown): Promise<SessionIdentity | null>;
  refreshMicrosoftProfilePhoto?(
    userId: string,
    accessToken: string,
  ): Promise<void>;
  getActiveIdentity(id: string): Promise<SessionIdentity | null>;
  resolveTestPersona(persona: unknown): Promise<SessionIdentity | null>;
  resolvePersonalPasskey?(
    proof: unknown,
    request: Request,
  ): Promise<SessionIdentity | null>;
}

export const TEST_PROVIDER_ID = "test-persona";

const sessionIdentitySchema = z.object({
  id: z.string().min(1),
  email: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  role: z.enum(["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"]),
  active: z.literal(true),
  locale: z.enum(["en", "ar"]),
  theme: z.enum(["SYSTEM", "LIGHT", "DARK"]),
});

/** No database or environment access occurs until injected callbacks are used. */
export function createAuthConfig(
  env: AuthEnvironment,
  dependencies: AuthDependencies,
): NextAuthConfig {
  const providers: NextAuthConfig["providers"] = [];
  if (env.microsoft) {
    const microsoft = MicrosoftEntraID({
      issuer: env.microsoft.issuer,
      clientId: env.microsoft.clientId,
      clientSecret: env.microsoft.clientSecret,
      // Auth.js validates ID-token claims. Do not set idToken:false.
      profile(profile) {
        return {
          id: typeof profile.oid === "string" ? profile.oid : "",
          name: typeof profile.name === "string" ? profile.name : "",
          email:
            typeof profile.email === "string"
              ? profile.email
              : typeof profile.preferred_username === "string"
                ? profile.preferred_username
                : null,
          image: null,
        };
      },
    });
    // Disable the provider's eager photo request before Mahamm validates the identity.
    microsoft.profile = microsoft.options!.profile!;
    microsoft.issuer = env.microsoft.issuer;
    providers.push(microsoft);
  }
  if (env.testMode) {
    const authorize = async (credentials: Partial<Record<string, unknown>>) => {
      const identity = await dependencies.resolveTestPersona(
        credentials.persona,
      );
      return identity
        ? {
            id: identity.id,
            mahammId: identity.id,
            name: identity.nameEn,
            email: identity.email,
            image: null,
          }
        : null;
    };
    const testProvider = Credentials({
      id: TEST_PROVIDER_ID,
      name: authMessages.Auth.developmentProvider,
      credentials: {
        persona: { label: authMessages.Auth.developmentPersona, type: "text" },
      },
      authorize,
    });
    // Credentials stores user options separately until Auth.js normalization.
    testProvider.id = TEST_PROVIDER_ID;
    testProvider.authorize = authorize;
    providers.push(testProvider);
  }
  const personal = env.personal;
  const resolvePasskey = dependencies.resolvePersonalPasskey;
  if (personal && resolvePasskey) {
    const authorize = async (
      credentials: Partial<Record<string, unknown>>,
      request: Request,
    ) => {
      if (
        request.headers.get("origin") !== personal.origin ||
        request.headers.get("sec-fetch-site") === "cross-site"
      )
        return null;
      const identity = await resolvePasskey(credentials.proof, request);
      return identity?.active
        ? {
            id: identity.id,
            mahammId: identity.id,
            name: identity.nameEn,
            email: identity.email,
            image: null,
          }
        : null;
    };
    const provider = Credentials({
      id: personalPasskeyProviderId,
      name: authMessages.PersonalAccess.passkey,
      credentials: { proof: { type: "text" } },
      authorize,
    });
    provider.id = personalPasskeyProviderId;
    provider.authorize = authorize;
    providers.push(provider);
  }
  const enabledProviders = new Set(
    providers.map((provider) =>
      typeof provider === "function" ? provider().id : provider.id,
    ),
  );

  return {
    secret: env.secret,
    providers,
    session: { strategy: "jwt" },
    debug: false,
    pages: { signIn: "/sign-in", error: "/sign-in" },
    logger: {
      // Auth errors may carry claims or request bodies; log only the error type.
      error() {
        console.error(
          "Authentication failure; check server auth configuration.",
        );
      },
    },
    callbacks: {
      async signIn({ user, account, profile }) {
        if (account?.provider === "microsoft-entra-id" && env.microsoft) {
          try {
            const identity = await dependencies.resolveMicrosoft(profile);
            if (!identity) return false;
            // Auth.js supplies a random provider-user ID; persist our own ID explicitly.
            user.mahammId = identity.id;
            if (
              account.access_token &&
              dependencies.refreshMicrosoftProfilePhoto
            ) {
              try {
                await dependencies.refreshMicrosoftProfilePhoto(
                  identity.id,
                  account.access_token,
                );
              } catch {
                // Sign-in still succeeds while Graph or the photo cache is unavailable.
              }
            }
            return true;
          } catch {
            return false;
          }
        }
        if (
          account?.provider === personalPasskeyProviderId &&
          enabledProviders.has(personalPasskeyProviderId)
        )
          return Boolean(user.mahammId);
        return (
          env.testMode &&
          account?.provider === TEST_PROVIDER_ID &&
          Boolean(user.mahammId)
        );
      },
      async jwt({ token, user, account }) {
        if (account) {
          if (!enabledProviders.has(account.provider) || !user?.mahammId)
            return null;
          token.sub = user.mahammId;
          token.mahammProvider = account.provider;
          token.mahammTenant =
            account.provider === "microsoft-entra-id"
              ? env.microsoft?.tenantId
              : account.provider === personalPasskeyProviderId
                ? "personal"
                : "test";
        }
        if (
          !token.sub ||
          typeof token.mahammProvider !== "string" ||
          !enabledProviders.has(token.mahammProvider)
        )
          return null;
        if (
          token.mahammProvider === "microsoft-entra-id" &&
          token.mahammTenant !== env.microsoft?.tenantId
        )
          return null;
        if (
          token.mahammProvider === personalPasskeyProviderId &&
          token.mahammTenant !== "personal"
        )
          return null;
        try {
          const identity = await dependencies.getActiveIdentity(token.sub);
          if (!identity || !identity.active) return null;
          // Ignore client session updates and reload authoritative state on each request.
          token.mahammIdentity = identity;
          token.name = identity.nameEn;
          token.email = identity.email;
          token.picture = null;
          return token;
        } catch {
          return null;
        }
      },
      async session({ session, token }) {
        const identity = sessionIdentitySchema.parse(token.mahammIdentity);
        session.user = {
          ...session.user,
          id: identity.id,
          role: identity.role,
          locale: identity.locale,
          theme: identity.theme,
          name: identity.nameEn,
          nameAr: identity.nameAr,
          email: identity.email,
          image: null,
        };
        return session;
      },
    },
  };
}
