import { describe, expect, it, vi } from "vitest";
import { ApiError, createApi, joinUrl } from "../mobile/src/lib/api";
import {
  anomalyIdFromNotification,
  anomalyTone,
  formatChange,
  formatCodeInput,
  formatRate,
  isCompleteCode,
  timeAgo,
} from "../mobile/src/lib/format";

describe("mobile API client", () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("sends the bearer token and reads JSON", async () => {
    const fetchImpl = vi.fn(async () => json(200, { headline: "ok" }));
    const api = createApi({ baseUrl: "https://app.example.com/", getToken: () => "tok_abcdefghijklmnopqrstuvwxyz", fetchImpl });
    const r = await api.overview();
    expect(r.headline).toBe("ok");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://app.example.com/api/v1/overview");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok_abcdefghijklmnopqrstuvwxyz");
  });

  it("pairs without a token", async () => {
    const fetchImpl = vi.fn(async () => json(200, { token: "t", expiresAt: "x", shop: { domain: "d", name: "n" } }));
    const api = createApi({ baseUrl: "https://app.example.com", getToken: () => null, fetchImpl });
    await api.pair("ABCD-EFGH", "Phone", "ios");
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(JSON.parse(String(init.body))).toMatchObject({ code: "ABCD-EFGH", platform: "ios" });
  });

  it("turns a 401 into an unpaired error with the server's message", async () => {
    const fetchImpl = vi.fn(async () => json(401, { error: "unauthorized", message: "Pair it again." }));
    const api = createApi({ baseUrl: "https://x", getToken: () => "tok_abcdefghijklmnopqrstuvwxyz", fetchImpl });
    const err = (await api.me().catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.isUnpaired).toBe(true);
    expect(err.message).toBe("Pair it again.");
  });

  it("reports network failures plainly", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Network request failed");
    });
    const api = createApi({ baseUrl: "https://x", getToken: () => "tok_abcdefghijklmnopqrstuvwxyz", fetchImpl });
    const err = (await api.overview().catch((e) => e)) as ApiError;
    expect(err.code).toBe("network");
  });

  it("joins URLs and encodes cursors", async () => {
    expect(joinUrl("https://a/", "/b")).toBe("https://a/b");
    const fetchImpl = vi.fn(async () => json(200, { items: [], nextCursor: null }));
    const api = createApi({ baseUrl: "https://a", getToken: () => "tok_abcdefghijklmnopqrstuvwxyz", fetchImpl });
    await api.anomalies("all", "a b+c");
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toBe("https://a/api/v1/anomalies?status=all&limit=20&cursor=a%20b%2Bc");
  });
});

describe("mobile formatting", () => {
  it("formats rates, changes and times", () => {
    expect(formatRate(0.1234)).toBe("12.3%");
    expect(formatRate(null)).toBe("—");
    expect(formatChange(-0.27)).toBe("−27%");
    expect(timeAgo(null)).toBe("never");
    expect(timeAgo("2027-01-01T00:00:00Z", new Date("2027-01-01T03:00:00Z"))).toBe("3 h ago");
  });

  it("formats the pairing code as it is typed", () => {
    expect(formatCodeInput("abcd")).toBe("ABCD");
    expect(formatCodeInput("abcdefgh")).toBe("ABCD-EFGH");
    expect(formatCodeInput("ab-cd efgh-zz")).toBe("ABCD-EFGH");
    expect(isCompleteCode("ABCD-EFGH")).toBe(true);
    expect(isCompleteCode("ABCD-EF")).toBe(false);
  });

  it("reads the anomaly from a notification and picks tones", () => {
    expect(anomalyIdFromNotification({ type: "anomaly", anomalyId: "a1" })).toBe("a1");
    expect(anomalyIdFromNotification({ type: "anomaly", anomalyId: null })).toBeNull();
    expect(anomalyIdFromNotification(undefined)).toBeNull();
    expect(anomalyTone({ status: "open", category: "tracking", severity: "critical" })).toBe("info");
    expect(anomalyTone({ status: "resolved", category: "storefront", severity: "critical" })).toBe("ok");
  });
});
