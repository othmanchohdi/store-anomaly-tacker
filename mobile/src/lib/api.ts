/**
 * Client for the Store Anomaly Tracker read API (/api/v1). Plain TypeScript,
 * no React Native imports, so it is unit-tested from the repo's test suite.
 * Shapes mirror app/lib/client-views.ts on the server.
 */

export interface AnomalyDTO {
  id: string;
  metricKey: string;
  status: "open" | "resolved";
  severity: "critical" | "warning";
  category: "storefront" | "tracking" | "traffic" | "unknown";
  label: string;
  title: string;
  likelyCause: string;
  nextCheck: string;
  observed: number | null;
  baseline: number | null;
  change: number | null;
  date: string;
  detectedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

export interface MetricTile {
  key: string;
  label: string;
  status: "critical" | "warning" | "healthy" | "waiting";
  observed: number | null;
  baseline: number | null;
  change: number | null;
  note: string;
}

export interface Overview {
  apiVersion: number;
  generatedAt: string;
  shop: {
    domain: string;
    name: string;
    plan: string;
    timezone: string;
    today: string;
    lastCheckAt: string | null;
    pixelConnected: boolean;
  };
  headline: string;
  counts: { open: number; openCritical: number };
  tiles: MetricTile[];
  open: AnomalyDTO[];
}

export interface AnomalyPage {
  items: AnomalyDTO[];
  nextCursor: string | null;
}

export interface AnomalyDetail {
  anomaly: AnomalyDTO;
  alerts: { channel: string; status: string; sentAt: string }[];
}

export interface Me {
  shop: { domain: string; name: string };
  device: {
    id: string;
    label: string | null;
    platform: string | null;
    pushAlerts: boolean;
    pushRegistered: boolean;
    pairedAt: string;
    expiresAt: string;
  };
}

export interface PairResult {
  token: string;
  expiresAt: string;
  shop: { domain: string; name: string };
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
  /** The phone was unlinked or the store removed the app: go back to pairing. */
  get isUnpaired() {
    return this.status === 401;
  }
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ApiOptions {
  baseUrl: string;
  getToken: () => Promise<string | null> | string | null;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

export function createApi(opts: ApiOptions) {
  const doFetch: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init));

  async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth) {
      const token = await opts.getToken();
      if (!token) throw new ApiError(401, "unauthorized", "This phone is not paired.");
      headers.Authorization = `Bearer ${token}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await doFetch(joinUrl(opts.baseUrl, path), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new ApiError(0, "network", "Can't reach Anomaly Tracker. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 204) return undefined as T;
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // fall through
    }
    if (!res.ok) {
      const e = (json ?? {}) as { error?: string; message?: string };
      throw new ApiError(res.status, e.error ?? "error", e.message ?? `Request failed (${res.status}).`);
    }
    return json as T;
  }

  return {
    pair: (code: string, deviceName: string, platform: string, pushToken?: string | null) =>
      request<PairResult>("POST", "/api/v1/pair", { code, deviceName, platform, pushToken: pushToken ?? undefined }, false),
    me: () => request<Me>("GET", "/api/v1/me"),
    updateMe: (patch: { pushToken?: string | null; pushAlerts?: boolean; deviceName?: string }) =>
      request<Me>("PATCH", "/api/v1/me", patch),
    unlink: () => request<void>("DELETE", "/api/v1/me"),
    overview: () => request<Overview>("GET", "/api/v1/overview"),
    anomalies: (status: "open" | "resolved" | "all", cursor?: string | null) =>
      request<AnomalyPage>(
        "GET",
        `/api/v1/anomalies?status=${status}&limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),
    anomaly: (id: string) => request<AnomalyDetail>("GET", `/api/v1/anomalies/${encodeURIComponent(id)}`),
  };
}

export type Api = ReturnType<typeof createApi>;
