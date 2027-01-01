/**
 * The five outside connections (GA4, Google Ads, Meta, TikTok, Search
 * Console): parsers, OAuth URLs, token exchange, account listing and data
 * pulls, all against mocked platform responses. Nothing here calls a real API.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  latestDate,
  matchSearchConsoleSite,
  parseGa4Sessions,
  parseGoogleAdsClients,
  parseSearchConsoleReport,
  parseSearchConsoleSites,
} from "../app/lib/connectors/parsers";
import { seoDateFor } from "../app/lib/connectors/seo-date";
import {
  PlatformHttpError,
  PROVIDERS,
  ga4,
  googleAds,
  meta,
  missingEnv,
  redirectUriFor,
  searchConsole,
  tiktok,
} from "../app/services/connectors/providers.server";
import { CONNECTORS } from "../app/lib/engine/types";

const ENV: Record<string, string> = {
  SHOPIFY_APP_URL: "https://anomaly.example.com",
  GOOGLE_CLIENT_ID: "google-client",
  GOOGLE_CLIENT_SECRET: "google-secret",
  GOOGLE_ADS_DEVELOPER_TOKEN: "dev-token",
  META_APP_ID: "meta-app",
  META_APP_SECRET: "meta-secret",
  TIKTOK_APP_ID: "tt-app",
  TIKTOK_APP_SECRET: "tt-secret",
};
const ENV_KEYS = [
  ...Object.keys(ENV),
  "GOOGLE_ADS_LOGIN_CUSTOMER_ID",
  "GOOGLE_ADS_API_VERSION",
  "META_GRAPH_VERSION",
];

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let responder: (url: string, init: RequestInit) => { status?: number; body: unknown };

function json(body: unknown, status = 200) {
  return { status, body };
}

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, ENV);
  calls = [];
  responder = () => json({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init: RequestInit = {}) => {
      const u = String(url);
      calls.push({ url: u, init });
      const r = responder(u, init);
      return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of ENV_KEYS) delete process.env[k];
});

const header = (c: Call, name: string) => (c.init.headers as Record<string, string> | undefined)?.[name];
const body = (c: Call) => JSON.parse(String(c.init.body));
const query = (c: Call) => new URL(c.url).searchParams;
const ctx = (accountId: string, extra: Record<string, unknown> | null = null) => ({
  accountId,
  extra,
  timeZone: "UTC",
});

describe("setup status", () => {
  it("lists every connector and names the missing settings", () => {
    expect(CONNECTORS).toEqual(["ga4", "google_ads", "meta", "tiktok", "search_console"]);
    for (const id of CONNECTORS) expect(missingEnv(id)).toEqual([]);
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_ADS_DEVELOPER_TOKEN;
    process.env.META_APP_ID = "  ";
    expect(missingEnv("ga4")).toEqual(["GOOGLE_CLIENT_SECRET"]);
    expect(missingEnv("search_console")).toEqual(["GOOGLE_CLIENT_SECRET"]);
    expect(missingEnv("google_ads")).toEqual(["GOOGLE_CLIENT_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN"]);
    expect(missingEnv("meta")).toEqual(["META_APP_ID"]);
    expect(missingEnv("tiktok")).toEqual([]);
    expect(PROVIDERS.ga4.isConfigured()).toBe(false);
    expect(PROVIDERS.tiktok.isConfigured()).toBe(true);
  });

  it("builds one callback URL per platform", () => {
    process.env.SHOPIFY_APP_URL = "https://anomaly.example.com/";
    expect(redirectUriFor("search_console")).toBe("https://anomaly.example.com/oauth/search_console/callback");
    expect(redirectUriFor("google_ads")).toBe("https://anomaly.example.com/oauth/google_ads/callback");
  });
});

describe("approval screens (OAuth URLs)", () => {
  const redirect = "https://anomaly.example.com/oauth/x/callback";

  it("asks Google for read-only scopes with offline access", () => {
    const cases: [typeof ga4, string][] = [
      [ga4, "https://www.googleapis.com/auth/analytics.readonly"],
      [googleAds, "https://www.googleapis.com/auth/adwords"],
      [searchConsole, "https://www.googleapis.com/auth/webmasters.readonly"],
    ];
    for (const [p, scope] of cases) {
      const u = new URL(p.authorizeUrl("st4te", redirect));
      expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
      expect(u.searchParams.get("scope")).toBe(scope);
      expect(u.searchParams.get("client_id")).toBe("google-client");
      expect(u.searchParams.get("access_type")).toBe("offline");
      expect(u.searchParams.get("prompt")).toBe("consent");
      expect(u.searchParams.get("state")).toBe("st4te");
      expect(u.searchParams.get("redirect_uri")).toBe(redirect);
    }
  });

  it("asks Meta for ads_read on the configured Graph version", () => {
    const u = new URL(meta.authorizeUrl("s", redirect));
    expect(u.pathname).toBe("/v26.0/dialog/oauth");
    expect(u.searchParams.get("scope")).toBe("ads_read");
    process.env.META_GRAPH_VERSION = "v25.0";
    expect(new URL(meta.authorizeUrl("s", redirect)).pathname).toBe("/v25.0/dialog/oauth");
  });

  it("sends TikTok advertisers to the Business API portal", () => {
    const u = new URL(tiktok.authorizeUrl("s", redirect));
    expect(u.origin + u.pathname).toBe("https://business-api.tiktok.com/portal/auth");
    expect(u.searchParams.get("app_id")).toBe("tt-app");
    expect(u.searchParams.get("redirect_uri")).toBe(redirect);
  });
});

describe("Google tokens", () => {
  it("exchanges a code and keeps the refresh token", async () => {
    responder = () =>
      json({ access_token: "at", refresh_token: "rt", expires_in: 3600, scope: "analytics.readonly" });
    const t = await ga4.exchangeCode("code1", "https://r");
    expect(t.accessToken).toBe("at");
    expect(t.refreshToken).toBe("rt");
    expect(t.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 3500_000);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(String(calls[0].init.body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("client_secret")).toBe("google-secret");
  });

  it("flags a revoked refresh token as needing a reconnect", async () => {
    responder = () => json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400);
    const err = await searchConsole.refresh!("old").catch((e) => e);
    expect(err).toBeInstanceOf(PlatformHttpError);
    expect(err.auth).toBe(true);
    expect(err.message).toContain("expired or revoked");
  });
});

describe("GA4", () => {
  it("reads purchase events and sessions for the chosen property", async () => {
    responder = (_url, init) => {
      const b = JSON.parse(String(init.body));
      if (b.metrics[0].name === "sessions") {
        return json({ rows: [{ dimensionValues: [{ value: "20270119" }], metricValues: [{ value: "2210" }] }] });
      }
      return json({
        rows: [{ dimensionValues: [{ value: "20270119" }, { value: "purchase" }], metricValues: [{ value: "44" }] }],
      });
    };
    const counts = await ga4.fetchCounts("tok", ctx("123456"), "2027-01-19", "2027-01-19");
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://analyticsdata.googleapis.com/v1beta/properties/123456:runReport");
    expect(header(calls[0], "Authorization")).toBe("Bearer tok");
    expect(counts).toEqual(
      expect.arrayContaining([
        { date: "2027-01-19", hour: 0, metric: "purchase", value: 44 },
        { date: "2027-01-19", hour: 0, metric: "sessions", value: 2210 },
      ]),
    );
  });

  it("lists properties from account summaries", async () => {
    responder = () =>
      json({ accountSummaries: [{ displayName: "Brand", propertySummaries: [{ property: "properties/9", displayName: "Shop" }] }] });
    expect(await ga4.listAccounts("tok")).toEqual([{ id: "9", name: "Shop (Brand)" }]);
  });

  it("parses a sessions report", () => {
    expect(
      parseGa4Sessions({
        rows: [
          { dimensionValues: [{ value: "20270118" }], metricValues: [{ value: "1900.0" }] },
          { dimensionValues: [{ value: "bad" }], metricValues: [{ value: "3" }] },
        ],
      }),
    ).toEqual([{ date: "2027-01-18", hour: 0, metric: "sessions", value: 1900 }]);
  });
});

describe("Google Ads", () => {
  it("expands manager accounts into named client accounts", async () => {
    responder = (url, init) => {
      if (url.endsWith("customers:listAccessibleCustomers")) {
        return json({ resourceNames: ["customers/1112223333", "customers/4445556666"] });
      }
      const login = (init.headers as Record<string, string>)["login-customer-id"];
      if (login === "1112223333") {
        return json([
          {
            results: [
              { customerClient: { id: "1112223333", descriptiveName: "Agency MCC", manager: true, status: "ENABLED" } },
              { customerClient: { id: "7778889999", descriptiveName: "Store Ads", manager: false, status: "ENABLED" } },
              { customerClient: { id: "1231231234", descriptiveName: "Old", manager: false, status: "CANCELED" } },
            ],
          },
        ]);
      }
      return json({ error: { message: "The customer account can't be accessed because it is not yet enabled." } }, 403);
    };
    const accounts = await googleAds.listAccounts("tok");
    expect(calls[0].url).toBe("https://googleads.googleapis.com/v26/customers:listAccessibleCustomers");
    expect(header(calls[0], "developer-token")).toBe("dev-token");
    expect(header(calls[0], "login-customer-id")).toBeUndefined();
    expect(accounts).toEqual([
      { id: "4445556666", name: "Google Ads 444-555-6666", extra: { loginCustomerId: "4445556666" } },
      { id: "7778889999", name: "Store Ads (777-888-9999)", extra: { loginCustomerId: "1112223333" } },
    ]);
  });

  it("reads conversions through the login that reaches the account", async () => {
    responder = () =>
      json([
        {
          results: [
            { segments: { date: "2027-01-19", conversionActionCategory: "PURCHASE" }, metrics: { conversions: 30.4 } },
          ],
        },
      ]);
    process.env.GOOGLE_ADS_API_VERSION = "v25";
    const counts = await googleAds.fetchCounts("tok", ctx("777-888-9999", { loginCustomerId: "1112223333" }), "2027-01-17", "2027-01-19");
    expect(calls[0].url).toBe("https://googleads.googleapis.com/v25/customers/7778889999/googleAds:searchStream");
    expect(header(calls[0], "login-customer-id")).toBe("1112223333");
    expect(body(calls[0]).query).toContain("segments.date BETWEEN '2027-01-17' AND '2027-01-19'");
    expect(counts).toEqual([{ date: "2027-01-19", hour: 0, metric: "purchase", value: 30 }]);
  });

  it("falls back to the owner's manager account id when none is stored", async () => {
    process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID = "999-000-1111";
    responder = () => json([]);
    await googleAds.fetchCounts("tok", ctx("7778889999"), "2027-01-19", "2027-01-19");
    expect(header(calls[0], "login-customer-id")).toBe("9990001111");
  });

  it("parses customer clients", () => {
    expect(parseGoogleAdsClients({ results: [{ customerClient: { id: 42, manager: false } }] }, "1")).toEqual([
      { id: "42", name: "Google Ads 42", extra: { loginCustomerId: "1" } },
    ]);
  });
});

describe("Meta", () => {
  it("swaps the code for a long-lived token", async () => {
    responder = (url) =>
      url.includes("fb_exchange_token")
        ? json({ access_token: "long", expires_in: 5_184_000 })
        : json({ access_token: "short" });
    const t = await meta.exchangeCode("c", "https://r");
    expect(calls).toHaveLength(2);
    expect(query(calls[1]).get("fb_exchange_token")).toBe("short");
    expect(t.accessToken).toBe("long");
    expect(t.refreshToken).toBeUndefined();
    expect(t.expiresAt!.getTime() - Date.now()).toBeGreaterThan(59 * 86400_000);
  });

  it("lists pixels across pages of ad accounts", async () => {
    responder = (url) =>
      url.includes("after=p2")
        ? json({ data: [{ id: "act_2", name: "B", adspixels: { data: [{ id: "px2", name: "Pixel 2" }] } }] })
        : json({
            data: [{ id: "act_1", name: "A", adspixels: { data: [{ id: "px1", name: "Pixel 1" }] } }],
            paging: { next: "https://graph.facebook.com/v26.0/me/adaccounts?after=p2" },
          });
    const accounts = await meta.listAccounts("tok");
    expect(calls).toHaveLength(2);
    expect(accounts.map((a) => a.id)).toEqual(["px1", "px2"]);
    expect(accounts[1]).toEqual({ id: "px2", name: "Pixel 2 (B)", extra: { adAccountId: "act_2" } });
  });

  it("does not follow a paging link to another host", async () => {
    responder = () => json({ data: [], paging: { next: "https://evil.example.com/next" } });
    await meta.listAccounts("tok");
    expect(calls).toHaveLength(1);
  });

  it("reads pixel stats for whole local days", async () => {
    responder = () =>
      json({ data: [{ start_time: "2027-01-19T10:00:00+0000", data: [{ value: "Purchase", count: 7 }] }] });
    const counts = await meta.fetchCounts("tok", ctx("px1"), "2027-01-19", "2027-01-19");
    const q = query(calls[0]);
    expect(new URL(calls[0].url).pathname).toBe("/v26.0/px1/stats");
    expect(q.get("aggregation")).toBe("event");
    expect(Number(q.get("end_time")) - Number(q.get("start_time"))).toBe(86400);
    expect(counts).toEqual([{ date: "2027-01-19", hour: 10, metric: "purchase", value: 7 }]);
  });

  it("flags an expired token (code 190)", async () => {
    responder = () => json({ error: { message: "Session has expired", code: 190 } }, 400);
    const err = await meta.fetchCounts("tok", ctx("px1"), "2027-01-19", "2027-01-19").catch((e) => e);
    expect(err).toBeInstanceOf(PlatformHttpError);
    expect(err.auth).toBe(true);
  });
});

describe("TikTok", () => {
  it("exchanges the auth code and keeps the advertiser ids", async () => {
    responder = () =>
      json({ code: 0, data: { access_token: "tt", scope: [4, 5], advertiser_ids: ["701", "702"] } });
    const t = await tiktok.exchangeCode("auth", "https://r");
    expect(calls[0].url).toBe("https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/");
    expect(body(calls[0])).toEqual({ app_id: "tt-app", secret: "tt-secret", auth_code: "auth" });
    expect(t.raw).toEqual({ advertiserIds: ["701", "702"] });
  });

  it("names advertisers, and keeps bare ids when the name lookup fails", async () => {
    responder = () => json({ code: 0, data: { list: [{ advertiser_id: 701, name: "Store TT" }] } });
    const tokenSet = { accessToken: "tt", raw: { advertiserIds: ["701", "702"] } };
    expect(await tiktok.listAccounts("tt", tokenSet)).toEqual([
      { id: "701", name: "Store TT" },
      { id: "702", name: "Advertiser 702" },
    ]);
    expect(header(calls[0], "Access-Token")).toBe("tt");
    responder = () => json({ code: 40001, message: "no permission" });
    expect(await tiktok.listAccounts("tt", tokenSet)).toEqual([
      { id: "701", name: "Advertiser 701" },
      { id: "702", name: "Advertiser 702" },
    ]);
  });

  it("reads the daily report", async () => {
    responder = () =>
      json({
        code: 0,
        data: { list: [{ dimensions: { stat_time_day: "2027-01-19 00:00:00" }, metrics: { complete_payment: "12" } }] },
      });
    const counts = await tiktok.fetchCounts("tt", ctx("701"), "2027-01-19", "2027-01-19");
    const q = query(calls[0]);
    expect(q.get("advertiser_id")).toBe("701");
    expect(JSON.parse(q.get("metrics")!)).toContain("complete_payment");
    expect(counts).toEqual([{ date: "2027-01-19", hour: 0, metric: "purchase", value: 12 }]);
  });

  it("flags a revoked token even though TikTok answers HTTP 200", async () => {
    responder = () => json({ code: 40105, message: "Access token is incorrect or has been revoked." });
    const err = await tiktok.fetchCounts("tt", ctx("701"), "2027-01-19", "2027-01-19").catch((e) => e);
    expect(err).toBeInstanceOf(PlatformHttpError);
    expect(err.auth).toBe(true);
  });
});

describe("Google Search Console", () => {
  it("lists verified properties only", async () => {
    responder = () =>
      json({
        siteEntry: [
          { siteUrl: "https://www.store.com/", permissionLevel: "siteOwner" },
          { siteUrl: "sc-domain:store.com", permissionLevel: "siteFullUser" },
          { siteUrl: "https://other.com/", permissionLevel: "siteUnverifiedUser" },
        ],
      });
    const sites = await searchConsole.listAccounts("tok");
    expect(calls[0].url).toBe("https://www.googleapis.com/webmasters/v3/sites");
    expect(sites).toEqual([
      { id: "https://www.store.com/", name: "https://www.store.com/" },
      { id: "sc-domain:store.com", name: "store.com (domain property)" },
    ]);
  });

  it("picks the property that matches the store, domain property first", () => {
    const sites = parseSearchConsoleSites({
      siteEntry: [
        { siteUrl: "https://www.store.com/", permissionLevel: "siteOwner" },
        { siteUrl: "sc-domain:store.com", permissionLevel: "siteOwner" },
        { siteUrl: "https://blog.example.com/", permissionLevel: "siteOwner" },
      ],
    });
    expect(searchConsole.autoSelect!(sites, { domain: "store.myshopify.com", storefrontDomain: "www.store.com" })?.id).toBe(
      "sc-domain:store.com",
    );
    expect(matchSearchConsoleSite(sites.filter((s) => !s.id.startsWith("sc-domain:")), ["store.com"])?.id).toBe("https://www.store.com/");
    expect(matchSearchConsoleSite(sites, ["nothing.com", ""])).toBeNull();
    expect(matchSearchConsoleSite(sites, [])).toBeNull();
  });

  it("queries final daily clicks and impressions for the property", async () => {
    responder = () =>
      json({
        rows: [
          { keys: ["2027-01-16"], clicks: 310, impressions: 9100, ctr: 0.034, position: 12.1 },
          { keys: ["2027-01-17"], clicks: 290, impressions: 8800 },
        ],
      });
    const counts = await searchConsole.fetchCounts("tok", ctx("sc-domain:store.com"), "2027-01-14", "2027-01-20");
    expect(calls[0].url).toBe(
      "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Astore.com/searchAnalytics/query",
    );
    expect(body(calls[0])).toMatchObject({
      startDate: "2027-01-14",
      endDate: "2027-01-20",
      dimensions: ["date"],
      type: "web",
      dataState: "final",
    });
    expect(counts).toContainEqual({ date: "2027-01-17", hour: 0, metric: "organic_clicks", value: 290 });
    expect(counts).toContainEqual({ date: "2027-01-16", hour: 0, metric: "organic_impressions", value: 9100 });
    expect(latestDate(counts)).toBe("2027-01-17");
  });

  it("parses empty and odd reports", () => {
    expect(parseSearchConsoleReport({})).toEqual([]);
    expect(parseSearchConsoleReport({ rows: [{ keys: ["nope"], clicks: 3 }] })).toEqual([]);
    expect(latestDate([])).toBeNull();
  });

  it("checks the last day with final data, if it's recent", () => {
    const conn = (latestDataDate: unknown, status = "connected") => [
      { provider: "search_console", status, extra: { latestDataDate } },
    ];
    expect(seoDateFor(conn("2027-01-17"), "2027-01-20")).toBe("2027-01-17");
    expect(seoDateFor(conn("2027-01-10"), "2027-01-20")).toBeNull(); // stale
    expect(seoDateFor(conn("2027-01-21"), "2027-01-20")).toBeNull(); // future
    expect(seoDateFor(conn("2027-01-17", "error"), "2027-01-20")).toBeNull();
    expect(seoDateFor(conn(undefined), "2027-01-20")).toBeNull();
    expect(seoDateFor([], "2027-01-20")).toBeNull();
  });
});
