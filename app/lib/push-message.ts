/**
 * Phase 5: phone push notifications for new anomalies, sent through Expo's push
 * service (https://docs.expo.dev/push-notifications/sending-notifications/).
 * Pure helpers, unit-tested; no relative imports.
 */

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
/** Expo accepts at most 100 messages per request. */
export const EXPO_BATCH_SIZE = 100;
/** Android notification channel created by the mobile app. */
export const ANDROID_CHANNEL_ID = "alerts";

export interface PushAnomaly {
  id: string;
  title: string;
  severity: string;
  category: string;
  likelyCause: string;
}

export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  sound: "default";
  priority: "high";
  channelId: string;
  data: { type: "anomaly"; anomalyId: string | null; shopDomain: string };
}

function badge(a: PushAnomaly) {
  return a.category === "tracking" ? "Tracking" : a.severity === "critical" ? "Critical" : "Warning";
}

function clip(s: string, max: number) {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

/** One notification per device covering all new anomalies of a check. */
export function buildPushMessages(
  tokens: string[],
  anomalies: PushAnomaly[],
  shopName: string,
  shopDomain: string,
): ExpoMessage[] {
  if (tokens.length === 0 || anomalies.length === 0) return [];
  const first = anomalies[0];
  const single = anomalies.length === 1;
  const title = single
    ? clip(`${badge(first)}: ${first.title}`, 120)
    : clip(`${anomalies.length} new anomalies on ${shopName}`, 120);
  const body = single
    ? clip(first.likelyCause || shopName, 240)
    : clip(anomalies.slice(0, 3).map((a) => a.title).join(" · "), 240);
  return tokens.map((to) => ({
    to,
    title,
    body,
    sound: "default",
    priority: "high",
    channelId: ANDROID_CHANNEL_ID,
    data: { type: "anomaly", anomalyId: single ? first.id : null, shopDomain },
  }));
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface TicketResult {
  sent: number;
  /** Tokens Expo says are no longer valid (app removed, token rotated). */
  invalidTokens: string[];
  errors: string[];
}

/**
 * Reads Expo's push tickets. Tickets come back in the order of the messages.
 * Receipts (the later delivery check) are not read yet: TODO(phase 5 follow-up).
 */
export function parseTickets(messages: ExpoMessage[], body: unknown): TicketResult {
  const result: TicketResult = { sent: 0, invalidTokens: [], errors: [] };
  const data = (body as { data?: unknown })?.data;
  if (!Array.isArray(data)) {
    result.errors.push("Unexpected response from Expo");
    return result;
  }
  data.forEach((t: { status?: string; message?: string; details?: { error?: string } }, i) => {
    if (t?.status === "ok") {
      result.sent++;
      return;
    }
    const code = t?.details?.error;
    if (code === "DeviceNotRegistered" && messages[i]) result.invalidTokens.push(messages[i].to);
    result.errors.push(code || t?.message || "unknown error");
  });
  return result;
}
