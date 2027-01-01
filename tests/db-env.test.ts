import { describe, expect, it } from "vitest";
import { applyDbEnv, detectPrefix, resolveDbEnv } from "../app/lib/db-env.js";

const VERCEL = {
  STORE_ANOMALY_TACKER_DATABASE_URL: "postgres://u:p@db.prisma.io:5432/postgres?sslmode=require",
  STORE_ANOMALY_TACKER_DATABASE_URL_POOLED: "postgres://u:p@pooled.db.prisma.io:5432/postgres?sslmode=require",
  STORE_ANOMALY_TACKER_POSTGRES_URL: "postgres://u:p@db.prisma.io:5432/postgres?sslmode=require",
  STORE_ANOMALY_TACKER_PRISMA_DATABASE_URL: "postgres://u:p@db.prisma.io:5432/postgres?sslmode=require",
};

describe("db env", () => {
  it("keeps DATABASE_URL and DIRECT_URL when set", () => {
    const env = { ...VERCEL, DATABASE_URL: "postgres://a", DIRECT_URL: "postgres://b" };
    expect(resolveDbEnv(env)).toEqual({ DATABASE_URL: "postgres://a", DIRECT_URL: "postgres://b" });
  });

  it("maps Vercel's prefixed Prisma Postgres variables", () => {
    expect(detectPrefix(VERCEL)).toBe("STORE_ANOMALY_TACKER");
    expect(resolveDbEnv(VERCEL)).toEqual({
      DATABASE_URL: "postgres://u:p@pooled.db.prisma.io:5432/postgres?sslmode=require&pgbouncer=true",
      DIRECT_URL: "postgres://u:p@db.prisma.io:5432/postgres?sslmode=require",
    });
  });

  it("falls back to the direct URL when there is no pooled one", () => {
    const env = { MY_DB_DATABASE_URL: "postgres://d" };
    expect(resolveDbEnv(env)).toEqual({ DATABASE_URL: "postgres://d", DIRECT_URL: "postgres://d" });
  });

  it("ignores the integration's PRISMA_DATABASE_URL when picking the prefix", () => {
    const { STORE_ANOMALY_TACKER_DATABASE_URL_POOLED: _pooled, ...noPooled } = VERCEL;
    expect(detectPrefix(noPooled)).toBe("STORE_ANOMALY_TACKER");
    expect(resolveDbEnv(noPooled).DATABASE_URL).toBe(VERCEL.STORE_ANOMALY_TACKER_DATABASE_URL);
  });

  it("maps the unprefixed integration (DATABASE_URL direct, DATABASE_URL_POOLED pooled)", () => {
    const env = {
      DATABASE_URL: "postgres://direct",
      DATABASE_URL_POOLED: "postgres://pooled",
      PRISMA_DATABASE_URL: "prisma+postgres://old",
    };
    expect(resolveDbEnv(env)).toEqual({ DATABASE_URL: "postgres://pooled?pgbouncer=true", DIRECT_URL: "postgres://direct" });
  });

  it("uses DATABASE_URL for both when only it is set", () => {
    expect(resolveDbEnv({ DATABASE_URL: "postgres://x" })).toEqual({
      DATABASE_URL: "postgres://x",
      DIRECT_URL: "postgres://x",
    });
  });

  it("honours DATABASE_ENV_PREFIX when several prefixes exist", () => {
    const env = { A_DATABASE_URL: "postgres://a", B_DATABASE_URL: "postgres://b", DATABASE_ENV_PREFIX: "B" };
    expect(resolveDbEnv(env).DIRECT_URL).toBe("postgres://b");
    expect(detectPrefix({ A_DATABASE_URL: "x", B_DATABASE_URL: "y" })).toBeUndefined();
  });

  it("fills missing values in place only", () => {
    const env: Record<string, string | undefined> = { ...VERCEL, DIRECT_URL: "postgres://keep" };
    applyDbEnv(env);
    expect(env.DIRECT_URL).toBe("postgres://keep");
    expect(env.DATABASE_URL).toContain("pooled.db.prisma.io");
  });
});
