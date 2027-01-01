/**
 * Outside platforms: OAuth, account listing and read-only data pulls for
 * GA4, Google Ads, Meta, TikTok and Google Search Console.
 *
 * Every platform uses its own approval screen (OAuth). Only read scopes are
 * requested. Tokens are encrypted at rest (app/lib/crypto.server.ts).
 *
 * The credentials (client ids and secrets, developer tokens) come from
 * developer apps that the app owner creates on each platform. See SETUP.md
 * section 7 for every key, redirect URL and platform review.
 */
import {
  matchSearchConsoleSite,
  parseGa4Properties,
  parseGa4Report,
  parseGa4Sessions,
  parseGoogleAdsClients,
  parseGoogleAdsCustomers,
  parseGoogleAdsStream,
  parseMetaPixelStats,
  parseMetaPixels,
  parseSearchConsoleReport,
  parseSearchConsoleSites,
  parseTikTokReport,
  type AccountChoice,
  type PlatformCount,
} from "../../lib/connectors/parsers";
import type { ConnectorId } from "../../lib/engine/types";
import { addDays, startOfLocalDayUtc } from "../../lib/time";

export interface TokenSet {
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: Date | null;
  scopes?: string | null;
  /** Provider extras returned at token time (e.g. TikTok advertiser ids). */
  raw?: Record<string, unknown>;
}

export interface AccountOption {
  id: string;
  name: string;
  extra?: Record<string, unknown>;
}

export interface ConnectionContext {
  accountId: string;
  extra: Record<string, unknown> | null;
  timeZone: string;
}

export interface Provider {
  id: ConnectorId;
  label: string;
  description: string;
  /** Label on the connect button. */
  connectLabel: string;
  /** Environment variables the app owner must set before merchants can connect. */
  requiredEnv: string[];
  isConfigured(): boolean;
  /** Picks an account without asking when the choice is obvious (for example the store's own domain). */
  autoSelect?(accounts: AccountOption[], shop: { domain: string; storefrontDomain?: string | null }): AccountOption | null;
  authorizeUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<TokenSet>;
  refresh?(refreshToken: string): Promise<TokenSet>;
  listAccounts(token: string, tokenSet?: TokenSet): Promise<AccountOption[]>;
  /** Counts for local dates [from, to] inclusive. */
  fetchCounts(token: string, ctx: ConnectionContext, from: string, to: string): Promise<PlatformCount[]>;
}

const env = (k: string) => (process.env[k] ?? "").trim();

/** Environment variables from `names` that are empty or missing. */
export function missingEnvFor(names: string[]): string[] {
  return names.filter((n) => !env(n));
}

/** A platform answered with an error status. `auth` means the access was refused or revoked. */
export class PlatformHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly auth: boolean,
  ) {
    super(message);
  }
}

export async function http(url: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const err = Array.isArray(json) ? json[0]?.error : json?.error;
    const msg =
      (typeof err === "object" ? err?.message : null) ||
      json?.error_description ||
      (typeof err === "string" ? err : null) ||
      json?.message ||
      text.slice(0, 300);
    // 401, Google's invalid_grant on refresh, and Meta's expired-token code 190 all need a reconnect.
    const auth = res.status === 401 || err === "invalid_grant" || json?.error?.code === 190;
    throw new PlatformHttpError(`${res.status} ${msg}`, res.status, auth);
  }
  return json;
}

// ---------------------------------------------------------------- Google (GA4 + Ads)

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";

function googleAuthorizeUrl(scope: string, state: string, redirectUri: string) {
  const p = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri,
    response_type: "code",
    scope,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${GOOGLE_AUTH}?${p}`;
}

async function googleToken(body: Record<string, string>): Promise<TokenSet> {
  const json = await http(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"),
      client_secret: env("GOOGLE_CLIENT_SECRET"),
      ...body,
    }),
  });
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? null,
    expiresAt: json.expires_in ? new Date(Date.now() + json.expires_in * 1000) : null,
    scopes: json.scope ?? null,
  };
}

const googleBase = {
  exchangeCode: (code: string, redirectUri: string) =>
    googleToken({ code, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  refresh: (refreshToken: string) => googleToken({ refresh_token: refreshToken, grant_type: "refresh_token" }),
};

const GOOGLE_ENV = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];

export const ga4: Provider = {
  id: "ga4",
  label: "Google Analytics 4",
  description: "Sessions and purchases, for tracking checks",
  connectLabel: "Connect with Google",
  requiredEnv: GOOGLE_ENV,
  isConfigured: () => missingEnvFor(GOOGLE_ENV).length === 0,
  authorizeUrl: (state, redirectUri) =>
    googleAuthorizeUrl("https://www.googleapis.com/auth/analytics.readonly", state, redirectUri),
  ...googleBase,
  async listAccounts(token) {
    const json = await http("https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200", {
      headers: { Authorization: `Bearer ${token}` },
    });
    return parseGa4Properties(json);
  },
  async fetchCounts(token, ctx, from, to) {
    // Dates are in the GA4 property's own time zone. Keep it the same as the store's.
    const url = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(ctx.accountId)}:runReport`;
    const post = (body: unknown) =>
      http(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const [events, sessions] = await Promise.all([
      post({
        dateRanges: [{ startDate: from, endDate: to }],
        dimensions: [{ name: "date" }, { name: "eventName" }],
        metrics: [{ name: "eventCount" }],
        dimensionFilter: {
          filter: {
            fieldName: "eventName",
            inListFilter: { values: ["purchase", "add_to_cart", "begin_checkout"] },
          },
        },
        limit: 10000,
      }),
      post({
        dateRanges: [{ startDate: from, endDate: to }],
        dimensions: [{ name: "date" }],
        metrics: [{ name: "sessions" }],
        limit: 1000,
      }),
    ]);
    return [...parseGa4Report(events), ...parseGa4Sessions(sessions)];
  },
};

// v23 to v26 were live on Jan 1 2027 (developers.google.com/google-ads/api/docs/sunset-dates).
// Each version is sunset about a year after release: check before launch.
const GOOGLE_ADS_VERSION = () => env("GOOGLE_ADS_API_VERSION") || "v26";
const GOOGLE_ADS_ENV = [...GOOGLE_ENV, "GOOGLE_ADS_DEVELOPER_TOKEN"];
/** Accessible customers checked for client accounts when listing (each costs one request). */
const GOOGLE_ADS_MAX_LOGINS = 20;

function googleAdsHeaders(token: string, loginCustomerId?: string | null) {
  const h: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "developer-token": env("GOOGLE_ADS_DEVELOPER_TOKEN"),
    "Content-Type": "application/json",
  };
  const loginId = loginCustomerId || env("GOOGLE_ADS_LOGIN_CUSTOMER_ID");
  if (loginId) h["login-customer-id"] = loginId.replace(/-/g, "");
  return h;
}

export const googleAds: Provider = {
  id: "google_ads",
  label: "Google Ads",
  description: "Conversions, to compare with Shopify orders",
  connectLabel: "Connect with Google",
  requiredEnv: GOOGLE_ADS_ENV,
  isConfigured: () => missingEnvFor(GOOGLE_ADS_ENV).length === 0,
  authorizeUrl: (state, redirectUri) =>
    googleAuthorizeUrl("https://www.googleapis.com/auth/adwords", state, redirectUri),
  ...googleBase,
  async listAccounts(token) {
    const base = `https://googleads.googleapis.com/${GOOGLE_ADS_VERSION()}`;
    const json = await http(`${base}/customers:listAccessibleCustomers`, { headers: googleAdsHeaders(token, null) });
    const direct = parseGoogleAdsCustomers(json);
    // Expand each accessible customer (manager accounts included) into its
    // client accounts with names, remembering which login reaches each one.
    const query =
      "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.status " +
      "FROM customer_client WHERE customer_client.level <= 1";
    const seen = new Map<string, AccountOption>();
    for (const login of direct.slice(0, GOOGLE_ADS_MAX_LOGINS)) {
      try {
        const stream = await http(`${base}/customers/${login.id}/googleAds:searchStream`, {
          method: "POST",
          headers: googleAdsHeaders(token, login.id),
          body: JSON.stringify({ query }),
        });
        for (const c of parseGoogleAdsClients(stream, login.id)) {
          // Prefer the account's own login over reaching it through a manager.
          if (!seen.has(c.id) || c.id === login.id) seen.set(c.id, c);
        }
      } catch {
        // Cancelled or suspended accounts refuse queries; keep the bare entry.
        if (!seen.has(login.id)) seen.set(login.id, { ...login, extra: { loginCustomerId: login.id } });
      }
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  },
  async fetchCounts(token, ctx, from, to) {
    const query =
      "SELECT segments.date, segments.conversion_action_category, metrics.conversions " +
      `FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}'`;
    const json = await http(
      `https://googleads.googleapis.com/${GOOGLE_ADS_VERSION()}/customers/${ctx.accountId.replace(/-/g, "")}/googleAds:searchStream`,
      {
        method: "POST",
        headers: googleAdsHeaders(token, (ctx.extra?.loginCustomerId as string | undefined) ?? null),
        body: JSON.stringify({ query }),
      },
    );
    return parseGoogleAdsStream(json);
  },
};

// ---------------------------------------------------------------- Meta

// v26.0 was the newest Graph API version on Jan 1 2027 (v25.0 expires Jul 2028).
const META_VERSION = () => env("META_GRAPH_VERSION") || "v26.0";
const graph = (path: string) => `https://graph.facebook.com/${META_VERSION()}${path}`;
const META_ENV = ["META_APP_ID", "META_APP_SECRET"];

export const meta: Provider = {
  id: "meta",
  label: "Meta (Facebook and Instagram ads)",
  description: "Pixel events and purchases",
  connectLabel: "Connect with Meta",
  requiredEnv: META_ENV,
  isConfigured: () => missingEnvFor(META_ENV).length === 0,
  authorizeUrl(state, redirectUri) {
    const p = new URLSearchParams({
      client_id: env("META_APP_ID"),
      redirect_uri: redirectUri,
      state,
      scope: "ads_read",
      response_type: "code",
    });
    return `https://www.facebook.com/${META_VERSION()}/dialog/oauth?${p}`;
  },
  async exchangeCode(code, redirectUri) {
    const short = await http(
      graph(
        `/oauth/access_token?${new URLSearchParams({
          client_id: env("META_APP_ID"),
          client_secret: env("META_APP_SECRET"),
          redirect_uri: redirectUri,
          code,
        })}`,
      ),
    );
    // Long-lived user token (about 60 days). Meta has no refresh token:
    // the merchant reconnects when it expires (the app shows the error).
    const long = await http(
      graph(
        `/oauth/access_token?${new URLSearchParams({
          grant_type: "fb_exchange_token",
          client_id: env("META_APP_ID"),
          client_secret: env("META_APP_SECRET"),
          fb_exchange_token: short.access_token,
        })}`,
      ),
    );
    return {
      accessToken: long.access_token,
      expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null,
      scopes: "ads_read",
    };
  },
  async listAccounts(token) {
    // Pixels live under ad accounts. Follow up to 4 pages of ad accounts.
    const rows: any[] = [];
    let next: string | null = graph(
      `/me/adaccounts?fields=id,name,adspixels{id,name}&limit=50&access_token=${encodeURIComponent(token)}`,
    );
    for (let page = 0; next && page < 4; page++) {
      const json: any = await http(next);
      rows.push(...(json?.data ?? []));
      next = typeof json?.paging?.next === "string" && json.paging.next.startsWith("https://graph.facebook.com/")
        ? json.paging.next
        : null;
    }
    return parseMetaPixels(rows.map((a: any) => ({ id: a.id, name: a.name ?? a.id, pixels: a.adspixels })));
  },
  async fetchCounts(token, ctx, from, to) {
    const start = Math.floor(startOfLocalDayUtc(from, ctx.timeZone).getTime() / 1000);
    const end = Math.floor(startOfLocalDayUtc(addDays(to, 1), ctx.timeZone).getTime() / 1000);
    const json = await http(
      graph(
        `/${encodeURIComponent(ctx.accountId)}/stats?${new URLSearchParams({
          aggregation: "event",
          start_time: String(start),
          end_time: String(end),
          access_token: token,
        })}`,
      ),
    );
    return parseMetaPixelStats(json, ctx.timeZone);
  },
};

// ---------------------------------------------------------------- TikTok

const TIKTOK_API = "https://business-api.tiktok.com/open_api/v1.3";
const TIKTOK_ENV = ["TIKTOK_APP_ID", "TIKTOK_APP_SECRET"];
/** TikTok answers HTTP 200 with its own code. These codes mean the token is no longer valid. */
const TIKTOK_AUTH_CODES = new Set([40100, 40102, 40104, 40105]);

function tiktokCheck(json: any, what: string) {
  if (json?.code === 0 || json?.code === undefined) return json;
  throw new PlatformHttpError(`TikTok ${what}: ${json.message ?? `error ${json.code}`}`, 200, TIKTOK_AUTH_CODES.has(Number(json.code)));
}

export const tiktok: Provider = {
  id: "tiktok",
  label: "TikTok Ads",
  description: "Events and conversions",
  connectLabel: "Connect with TikTok",
  requiredEnv: TIKTOK_ENV,
  isConfigured: () => missingEnvFor(TIKTOK_ENV).length === 0,
  authorizeUrl(state, redirectUri) {
    const p = new URLSearchParams({ app_id: env("TIKTOK_APP_ID"), state, redirect_uri: redirectUri });
    return `https://business-api.tiktok.com/portal/auth?${p}`;
  },
  async exchangeCode(code) {
    const json = await http(`${TIKTOK_API}/oauth2/access_token/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: env("TIKTOK_APP_ID"), secret: env("TIKTOK_APP_SECRET"), auth_code: code }),
    });
    if (json?.code !== 0) throw new Error(`TikTok: ${json?.message ?? "token exchange failed"}`);
    // TikTok access tokens don't expire; the advertiser revokes them in TikTok.
    return {
      accessToken: json.data.access_token,
      scopes: Array.isArray(json.data.scope) ? json.data.scope.join(",") : null,
      raw: { advertiserIds: json.data.advertiser_ids ?? [] },
    };
  },
  async listAccounts(token, tokenSet) {
    const ids = ((tokenSet?.raw?.advertiserIds as string[]) ?? []).map(String);
    if (ids.length === 0) return [];
    try {
      const json = await http(
        `${TIKTOK_API}/advertiser/info/?advertiser_ids=${encodeURIComponent(JSON.stringify(ids))}`,
        { headers: { "Access-Token": token } },
      );
      tiktokCheck(json, "advertiser info");
      const names = new Map<string, string>(
        (json?.data?.list ?? []).map((a: any) => [String(a.advertiser_id), a.name]),
      );
      return ids.map((id) => ({ id, name: names.get(id) ?? `Advertiser ${id}` }));
    } catch {
      return ids.map((id) => ({ id, name: `Advertiser ${id}` }));
    }
  },
  async fetchCounts(token, ctx, from, to) {
    const p = new URLSearchParams({
      advertiser_id: ctx.accountId,
      report_type: "BASIC",
      data_level: "AUCTION_ADVERTISER",
      dimensions: JSON.stringify(["stat_time_day"]),
      metrics: JSON.stringify(["complete_payment", "web_event_add_to_cart", "initiate_checkout"]),
      start_date: from,
      end_date: to,
      page_size: "100",
    });
    const json = await http(`${TIKTOK_API}/report/integrated/get/?${p}`, { headers: { "Access-Token": token } });
    return parseTikTokReport(tiktokCheck(json, "report"));
  },
};

// ---------------------------------------------------------------- Google Search Console

const GSC_API = "https://www.googleapis.com/webmasters/v3";

export const searchConsole: Provider = {
  id: "search_console",
  label: "Google Search Console",
  description: "Organic clicks and impressions for SEO alerts",
  connectLabel: "Connect with Google",
  requiredEnv: GOOGLE_ENV,
  isConfigured: () => missingEnvFor(GOOGLE_ENV).length === 0,
  authorizeUrl: (state, redirectUri) =>
    googleAuthorizeUrl("https://www.googleapis.com/auth/webmasters.readonly", state, redirectUri),
  ...googleBase,
  autoSelect: (accounts, shop) =>
    matchSearchConsoleSite(accounts as AccountChoice[], [shop.storefrontDomain ?? "", shop.domain]),
  async listAccounts(token) {
    const json = await http(`${GSC_API}/sites`, { headers: { Authorization: `Bearer ${token}` } });
    return parseSearchConsoleSites(json);
  },
  async fetchCounts(token, ctx, from, to) {
    // Final data only: the last 2-3 days are still being processed and would look like a drop.
    // Search Console dates are Pacific Time, whatever the store's time zone.
    const json = await http(`${GSC_API}/sites/${encodeURIComponent(ctx.accountId)}/searchAnalytics/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        startDate: from,
        endDate: to,
        dimensions: ["date"],
        type: "web",
        dataState: "final",
        rowLimit: 1000,
      }),
    });
    return parseSearchConsoleReport(json);
  },
};

export const PROVIDERS: Record<ConnectorId, Provider> = {
  ga4,
  google_ads: googleAds,
  meta,
  tiktok,
  search_console: searchConsole,
};

/** Environment variables a platform still needs (empty when it's ready). */
export function missingEnv(id: ConnectorId): string[] {
  return missingEnvFor(PROVIDERS[id].requiredEnv);
}

export function getProvider(id: string): Provider | null {
  return (PROVIDERS as Record<string, Provider>)[id] ?? null;
}

export function redirectUriFor(id: ConnectorId): string {
  return `${(process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "")}/oauth/${id}/callback`;
}
