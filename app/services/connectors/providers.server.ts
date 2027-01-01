/**
 * Ad and analytics platforms: OAuth, account listing and read-only data pulls.
 *
 * Every platform uses its own approval screen (OAuth). Only read scopes are
 * requested. Tokens are encrypted at rest (app/lib/crypto.server.ts).
 *
 * The credentials (client ids and secrets, developer tokens) come from
 * developer apps that the app owner creates on each platform. See SETUP.md.
 */
import {
  parseGa4Properties,
  parseGa4Report,
  parseGoogleAdsCustomers,
  parseGoogleAdsStream,
  parseMetaPixelStats,
  parseMetaPixels,
  parseTikTokReport,
  type PlatformCount,
} from "../../lib/connectors/parsers";
import type { AdPlatform } from "../../lib/engine/types";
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
  id: AdPlatform;
  label: string;
  description: string;
  isConfigured(): boolean;
  authorizeUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<TokenSet>;
  refresh?(refreshToken: string): Promise<TokenSet>;
  listAccounts(token: string, tokenSet?: TokenSet): Promise<AccountOption[]>;
  /** Counts for local dates [from, to] inclusive. */
  fetchCounts(token: string, ctx: ConnectionContext, from: string, to: string): Promise<PlatformCount[]>;
}

const env = (k: string) => process.env[k] ?? "";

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
    const msg = json?.error?.message || json?.error_description || json?.message || text.slice(0, 300);
    throw new Error(`${res.status} ${msg}`);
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

export const ga4: Provider = {
  id: "ga4",
  label: "Google Analytics 4",
  description: "Sessions and purchases, for tracking checks",
  isConfigured: () => !!env("GOOGLE_CLIENT_ID") && !!env("GOOGLE_CLIENT_SECRET"),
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
    const json = await http(
      `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(ctx.accountId)}:runReport`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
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
      },
    );
    return parseGa4Report(json);
  },
};

const GOOGLE_ADS_VERSION = () => env("GOOGLE_ADS_API_VERSION") || "v22"; // TODO(verify): current version

function googleAdsHeaders(token: string, ctx?: ConnectionContext) {
  const h: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "developer-token": env("GOOGLE_ADS_DEVELOPER_TOKEN"),
    "Content-Type": "application/json",
  };
  const loginId = (ctx?.extra?.loginCustomerId as string) || env("GOOGLE_ADS_LOGIN_CUSTOMER_ID");
  if (loginId) h["login-customer-id"] = loginId.replace(/-/g, "");
  return h;
}

export const googleAds: Provider = {
  id: "google_ads",
  label: "Google Ads",
  description: "Conversions, to compare with Shopify orders",
  isConfigured: () =>
    !!env("GOOGLE_CLIENT_ID") && !!env("GOOGLE_CLIENT_SECRET") && !!env("GOOGLE_ADS_DEVELOPER_TOKEN"),
  authorizeUrl: (state, redirectUri) =>
    googleAuthorizeUrl("https://www.googleapis.com/auth/adwords", state, redirectUri),
  ...googleBase,
  async listAccounts(token) {
    const json = await http(
      `https://googleads.googleapis.com/${GOOGLE_ADS_VERSION()}/customers:listAccessibleCustomers`,
      { headers: googleAdsHeaders(token) },
    );
    return parseGoogleAdsCustomers(json);
  },
  async fetchCounts(token, ctx, from, to) {
    const query =
      "SELECT segments.date, segments.conversion_action_category, metrics.conversions " +
      `FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}'`;
    const json = await http(
      `https://googleads.googleapis.com/${GOOGLE_ADS_VERSION()}/customers/${ctx.accountId.replace(/-/g, "")}/googleAds:searchStream`,
      { method: "POST", headers: googleAdsHeaders(token, ctx), body: JSON.stringify({ query }) },
    );
    return parseGoogleAdsStream(json);
  },
};

// ---------------------------------------------------------------- Meta

const META_VERSION = () => env("META_GRAPH_VERSION") || "v23.0"; // TODO(verify): current version
const graph = (path: string) => `https://graph.facebook.com/${META_VERSION()}${path}`;

export const meta: Provider = {
  id: "meta",
  label: "Meta (Facebook and Instagram ads)",
  description: "Pixel events and purchases",
  isConfigured: () => !!env("META_APP_ID") && !!env("META_APP_SECRET"),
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
    const accounts = await http(
      graph(`/me/adaccounts?fields=id,name,adspixels{id,name}&limit=50&access_token=${encodeURIComponent(token)}`),
    );
    return parseMetaPixels(
      (accounts?.data ?? []).map((a: any) => ({ id: a.id, name: a.name ?? a.id, pixels: a.adspixels })),
    );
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

export const tiktok: Provider = {
  id: "tiktok",
  label: "TikTok Ads",
  description: "Events and conversions",
  isConfigured: () => !!env("TIKTOK_APP_ID") && !!env("TIKTOK_APP_SECRET"),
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
    return parseTikTokReport(json);
  },
};

export const PROVIDERS: Record<AdPlatform, Provider> = { ga4, google_ads: googleAds, meta, tiktok };

export function getProvider(id: string): Provider | null {
  return (PROVIDERS as Record<string, Provider>)[id] ?? null;
}

export function redirectUriFor(id: AdPlatform): string {
  return `${(process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "")}/oauth/${id}/callback`;
}
