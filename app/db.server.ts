import { PrismaClient } from "@prisma/client";
import { applyDbEnv } from "./lib/db-env.js";

// Map Vercel's prefixed Prisma Postgres variables onto DATABASE_URL / DIRECT_URL
// before the client reads them.
applyDbEnv(process.env);

declare global {
  // eslint-disable-next-line no-var
  var prismaGlobal: PrismaClient;
}

if (process.env.NODE_ENV !== "production") {
  if (!global.prismaGlobal) {
    global.prismaGlobal = new PrismaClient();
  }
}

const prisma = global.prismaGlobal ?? new PrismaClient();

export default prisma;
