import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

const globalForPrisma = globalThis as unknown as {
  mahammPrisma?: PrismaClient;
};

function createClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5_000 }),
    // Do not log query parameters: they can contain private task content.
    log: [],
  });
}

export const db = globalForPrisma.mahammPrisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.mahammPrisma = db;
