import type { Anomaly, Shop } from "@prisma/client";
import prisma from "../db.server";
import {
  EXPO_BATCH_SIZE,
  EXPO_PUSH_URL,
  buildPushMessages,
  chunk,
  parseTickets,
  type ExpoMessage,
  type TicketResult,
} from "../lib/push-message";

/**
 * Sends Expo push messages. EXPO_ACCESS_TOKEN is optional: set it only if you
 * turn on "Enhanced push security" for the project in Expo (docs/PHASE-4-5.md).
 */
export async function sendExpoPush(messages: ExpoMessage[]): Promise<TicketResult> {
  const total: TicketResult = { sent: 0, invalidTokens: [], errors: [] };
  for (const batch of chunk(messages, EXPO_BATCH_SIZE)) {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        total.errors.push(`Expo returned ${res.status}`);
        continue;
      }
      const r = parseTickets(batch, await res.json());
      total.sent += r.sent;
      total.invalidTokens.push(...r.invalidTokens);
      total.errors.push(...r.errors);
    } catch (err) {
      total.errors.push(String((err as Error).message ?? err));
    }
  }
  return total;
}

/**
 * Phone notifications for new anomalies: one message per paired phone that
 * has notifications on. Returns null when no phone is set up for push.
 * TODO(open decision): push is on for every plan, like email.
 */
export async function deliverPush(shop: Shop, anomalies: Anomaly[], now = new Date()) {
  const sessions = await prisma.clientSession.findMany({
    where: {
      shopId: shop.id,
      kind: "mobile",
      revokedAt: null,
      expiresAt: { gt: now },
      pushAlerts: true,
      pushToken: { not: null },
    },
    select: { pushToken: true },
  });
  const tokens = [...new Set(sessions.map((s) => s.pushToken!).filter(Boolean))];
  if (tokens.length === 0) return null;
  const messages = buildPushMessages(tokens, anomalies, shop.name || shop.domain, shop.domain);
  const result = await sendExpoPush(messages);
  if (result.invalidTokens.length) {
    await prisma.clientSession.updateMany({
      where: { pushToken: { in: result.invalidTokens } },
      data: { pushToken: null },
    });
  }
  return result;
}
