// Works out which Postgres URLs Prisma should use.
//
// prisma/schema.prisma reads DATABASE_URL (pooled, app traffic) and DIRECT_URL
// (direct, migrations). When those are set (local .env, Neon, Supabase), they win.
// Vercel's Prisma Postgres integration instead creates prefixed variables, e.g.
//   STORE_ANOMALY_TACKER_DATABASE_URL         direct (db.prisma.io)
//   STORE_ANOMALY_TACKER_DATABASE_URL_POOLED  pooled (pooled.db.prisma.io, PgBouncer transaction mode)
//   STORE_ANOMALY_TACKER_POSTGRES_URL         same as the direct one
// This maps them onto DATABASE_URL / DIRECT_URL. The prefix is detected, or can
// be forced with DATABASE_ENV_PREFIX (e.g. "STORE_ANOMALY_TACKER").
// Plain JS so the build script can use it without a TypeScript step.

/**
 * @param {Record<string, string | undefined>} env
 * @returns {string | undefined}
 */
export function detectPrefix(env) {
  if (env.DATABASE_ENV_PREFIX) return env.DATABASE_ENV_PREFIX.replace(/_$/, "");
  const pick = (re) => {
    const found = [
      ...new Set(
        Object.keys(env)
          .filter((k) => env[k])
          .map((k) => k.match(re)?.[1])
          .filter((x) => x && x !== "PRISMA"),
      ),
    ];
    return found.length === 1 ? found[0] : undefined;
  };
  // <prefix>_PRISMA_DATABASE_URL is the integration's own extra variable, not another prefix.
  return pick(/^(.+)_DATABASE_URL_POOLED$/) ?? pick(/^(.+?)(?:_PRISMA)?_DATABASE_URL$/);
}

/**
 * Prisma ORM 6 uses prepared statements, which PgBouncer in transaction mode
 * does not keep between transactions; pgbouncer=true turns them off.
 * @param {string} url
 */
export function withPgbouncer(url) {
  if (/[?&]pgbouncer=/.test(url)) return url;
  return url + (url.includes("?") ? "&" : "?") + "pgbouncer=true";
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ DATABASE_URL?: string, DIRECT_URL?: string }}
 */
export function resolveDbEnv(env) {
  // Unprefixed integration: DATABASE_URL is direct, DATABASE_URL_POOLED pooled.
  if (env.DATABASE_URL_POOLED && env.DATABASE_URL && !env.DIRECT_URL) {
    return { DATABASE_URL: withPgbouncer(env.DATABASE_URL_POOLED), DIRECT_URL: env.DATABASE_URL };
  }
  const prefix = detectPrefix(env);
  const p = (name) => (prefix ? env[`${prefix}_${name}`] : undefined) || undefined;

  const pooled = p("DATABASE_URL_POOLED");
  const direct = p("DATABASE_URL") || p("POSTGRES_URL");

  const DATABASE_URL = env.DATABASE_URL || (pooled ? withPgbouncer(pooled) : direct);
  const DIRECT_URL = env.DIRECT_URL || direct || env.DATABASE_URL || DATABASE_URL;
  return { DATABASE_URL, DIRECT_URL };
}

/**
 * Sets DATABASE_URL / DIRECT_URL in place to the resolved values.
 * @param {Record<string, string | undefined>} env
 */
export function applyDbEnv(env) {
  const { DATABASE_URL, DIRECT_URL } = resolveDbEnv(env);
  if (DATABASE_URL) env.DATABASE_URL = DATABASE_URL;
  if (DIRECT_URL) env.DIRECT_URL = DIRECT_URL;
  return env;
}
