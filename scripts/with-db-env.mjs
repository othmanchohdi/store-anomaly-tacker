#!/usr/bin/env node
// Runs a command with DATABASE_URL / DIRECT_URL filled in (see app/lib/db-env.js).
// Usage: node scripts/with-db-env.mjs prisma migrate deploy
import { spawnSync } from "node:child_process";
import { applyDbEnv } from "../app/lib/db-env.js";

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error("usage: node scripts/with-db-env.mjs <command> [args...]");
  process.exit(2);
}
const env = applyDbEnv({ ...process.env });
console.log(
  `[db-env] DATABASE_URL ${env.DATABASE_URL ? "set" : "missing"}, DIRECT_URL ${env.DIRECT_URL ? "set" : "missing"}`,
);
const r = spawnSync(cmd, args, { stdio: "inherit", env, shell: process.platform === "win32" });
process.exit(r.status ?? 1);
