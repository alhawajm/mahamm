import type { DefaultSession } from "next-auth";
import type { Locale, Role, ThemePref } from "../generated/prisma/client";

declare module "next-auth" {
  interface User {
    mahammId?: string;
  }
  interface Session {
    user: {
      id: string;
      role: Role;
      locale: Locale;
      theme: ThemePref;
      nameAr: string | null;
    } & DefaultSession["user"];
  }
}
