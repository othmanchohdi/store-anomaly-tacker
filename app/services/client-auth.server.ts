import type { ClientSession, Shop } from "@prisma/client";
import { redirect } from "react-router";
import prisma from "../db.server";
import {
  CODE_TTL_MS,
  MAX_SESSIONS_PER_KIND,
  SESSION_TTL_MS,
  WEB_COOKIE_NAME,
  generateLinkCode,
  generatePairingCode,
  generateSessionToken,
  hashLinkCode,
  hashPairingCode,
  hashSessionToken,
  isSessionActive,
  parseBearer,
  readCookie,
  shouldTouch,
  type ClientKind,
} from "../lib/client-auth";

/**
 * Phase 4-5 sign-in without a separate app login. See docs/PHASE-4-5.md.
 *
 * 1. In the embedded app (already authenticated by Shopify), the merchant asks
 *    for a code: issueAccessCode().
 * 2. The dashboard link or the phone redeems it once: redeemAccessCode().
 * 3. Later requests carry the session token (cookie for the dashboard, bearer
 *    header for the phone): authenticateClient().
 */

export interface AuthenticatedClient {
  session: ClientSession;
  shop: Shop;
}

export async function issueAccessCode(shopId: string, kind: ClientKind, now = new Date()) {
  // Housekeeping: drop this store's used or expired codes.
  await prisma.accessCode.deleteMany({
    where: { shopId, OR: [{ usedAt: { not: null } }, { expiresAt: { lt: now } }] },
  });
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS[kind]);
  for (let attempt = 0; ; attempt++) {
    const code = kind === "mobile" ? generatePairingCode() : generateLinkCode();
    const codeHash = kind === "mobile" ? hashPairingCode(code) : hashLinkCode(code);
    try {
      await prisma.accessCode.create({ data: { shopId, kind, codeHash, expiresAt } });
      return { code, expiresAt };
    } catch (err) {
      // A pairing-code collision is astronomically unlikely; try once more.
      if (attempt >= 1) throw err;
    }
  }
}

export interface RedeemMeta {
  label?: string | null;
  platform?: string | null;
  pushToken?: string | null;
}

/**
 * Uses a code once and creates a client session. Returns null for a wrong,
 * used or expired code, or a store that has uninstalled the app.
 */
export async function redeemAccessCode(kind: ClientKind, code: string, meta: RedeemMeta = {}, now = new Date()) {
  const codeHash = kind === "mobile" ? hashPairingCode(code) : hashLinkCode(code);
  const row = await prisma.accessCode.findUnique({ where: { codeHash } });
  if (!row || row.kind !== kind || row.usedAt || row.expiresAt <= now) return null;

  // Claim atomically so two redeems of the same code can't both succeed.
  const claimed = await prisma.accessCode.updateMany({
    where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return null;

  const shop = await prisma.shop.findUnique({ where: { id: row.shopId } });
  if (!shop || shop.uninstalledAt) return null;

  const token = generateSessionToken();
  const session = await prisma.clientSession.create({
    data: {
      shopId: shop.id,
      kind,
      tokenHash: hashSessionToken(token),
      label: meta.label ?? null,
      platform: meta.platform ?? null,
      pushToken: meta.pushToken ?? null,
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS[kind]),
      createdAt: now,
      lastUsedAt: now,
    },
  });
  if (meta.pushToken) await releasePushToken(meta.pushToken, session.id);
  await enforceSessionLimit(shop.id, kind, now);
  return { token, session, shop };
}

/** A phone holds one session: the same push token must not notify twice. */
export async function releasePushToken(pushToken: string, keepSessionId: string) {
  await prisma.clientSession.updateMany({
    where: { pushToken, id: { not: keepSessionId } },
    data: { pushToken: null },
  });
}

async function enforceSessionLimit(shopId: string, kind: ClientKind, now: Date) {
  const active = await prisma.clientSession.findMany({
    where: { shopId, kind, revokedAt: null, expiresAt: { gt: now } },
    orderBy: { lastUsedAt: "desc" },
    select: { id: true },
  });
  const extra = active.slice(MAX_SESSIONS_PER_KIND).map((s) => s.id);
  if (extra.length) {
    await prisma.clientSession.updateMany({
      where: { id: { in: extra } },
      data: { revokedAt: now, pushToken: null },
    });
  }
}

/** Reads the session token (dashboard cookie or phone bearer header) and checks it. */
export async function authenticateClient(
  request: Request,
  kind: ClientKind,
  now = new Date(),
): Promise<AuthenticatedClient | null> {
  const token =
    kind === "web"
      ? readCookie(request.headers.get("cookie"), WEB_COOKIE_NAME)
      : parseBearer(request.headers.get("authorization"));
  if (!token) return null;
  const s = await prisma.clientSession.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { shop: true },
  });
  if (!s || s.kind !== kind || !isSessionActive(s, now) || s.shop.uninstalledAt) return null;
  if (shouldTouch(s.lastUsedAt, now)) {
    await prisma.clientSession
      .update({
        where: { id: s.id },
        data: { lastUsedAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS[kind]) },
      })
      .catch((err) => console.error("client session touch failed", err));
  }
  const { shop, ...session } = s;
  return { session: session as ClientSession, shop };
}

export const NO_STORE = { "Cache-Control": "no-store" };

export function jsonError(status: number, error: string, message: string) {
  return Response.json({ error, message }, { status, headers: NO_STORE });
}

/** For /api/v1 routes: the phone's bearer token, or a 401 JSON response. */
export async function requireApiClient(request: Request): Promise<AuthenticatedClient> {
  const client = await authenticateClient(request, "mobile");
  if (!client) {
    throw jsonError(401, "unauthorized", "This phone is not paired, or it was unlinked. Pair it again from the app in Shopify admin.");
  }
  return client;
}

/** For /dashboard routes: the browser's cookie, or a redirect to the signed-out page. */
export async function requireDashboardClient(request: Request): Promise<AuthenticatedClient> {
  const client = await authenticateClient(request, "web");
  if (!client) throw redirect("/dashboard/signed-out");
  return client;
}

export async function listClientSessions(shopId: string, now = new Date()) {
  return prisma.clientSession.findMany({
    where: { shopId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: { lastUsedAt: "desc" },
  });
}

export async function revokeClientSession(shopId: string, id: string, now = new Date()) {
  const r = await prisma.clientSession.updateMany({
    where: { id, shopId, revokedAt: null },
    data: { revokedAt: now, pushToken: null },
  });
  return r.count === 1;
}

/** Uninstall, or "sign out everywhere". */
export async function revokeAllClientSessions(shopId: string, now = new Date()) {
  await prisma.$transaction([
    prisma.clientSession.updateMany({
      where: { shopId, revokedAt: null },
      data: { revokedAt: now, pushToken: null },
    }),
    prisma.accessCode.deleteMany({ where: { shopId } }),
  ]);
}

/** Cookies are Secure everywhere except plain-http local development. */
export function isSecureRequest(request: Request) {
  return new URL(request.url).protocol === "https:";
}
