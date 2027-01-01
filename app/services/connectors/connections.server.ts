import type { Connection, Shop } from "@prisma/client";
import prisma from "../../db.server";
import { decryptOrNull, encrypt, randomToken } from "../../lib/crypto.server";
import { latestDate } from "../../lib/connectors/parsers";
import { CONNECTORS, type ConnectorId } from "../../lib/engine/types";
import { getPlan } from "../../lib/plans";
import { addDays, toLocalParts } from "../../lib/time";
import { replaceBuckets } from "../buckets.server";
import {
  getProvider,
  PlatformHttpError,
  redirectUriFor,
  type AccountOption,
  type TokenSet,
} from "./providers.server";

const STATE_TTL_MS = 15 * 60_000;

export class ConnectionError extends Error {}

export async function countConnectedAccounts(shopId: string) {
  return prisma.connection.count({
    where: { shopId, status: { in: ["connected", "pending"] }, provider: { in: CONNECTORS } },
  });
}

/** Creates a one-time state and returns the platform's approval URL. */
export async function startConnect(shop: Shop, providerId: string): Promise<string> {
  const provider = getProvider(providerId);
  if (!provider) throw new ConnectionError("Unknown platform.");
  if (!provider.isConfigured()) {
    throw new ConnectionError(`${provider.label} is not set up for this app yet.`);
  }
  const existing = await prisma.connection.findUnique({
    where: { shopId_provider: { shopId: shop.id, provider: provider.id } },
  });
  const alreadyCounted = existing && ["connected", "pending"].includes(existing.status);
  const plan = getPlan(shop.plan);
  if (!alreadyCounted && (await countConnectedAccounts(shop.id)) >= plan.maxAdAccounts) {
    throw new ConnectionError(
      `The ${plan.name} plan includes ${plan.maxAdAccounts} connected account${plan.maxAdAccounts === 1 ? "" : "s"}. Choose a larger plan to connect more.`,
    );
  }
  const state = randomToken(24);
  await prisma.oAuthState.create({
    data: { state, shopId: shop.id, provider: provider.id, expiresAt: new Date(Date.now() + STATE_TTL_MS) },
  });
  return provider.authorizeUrl(state, redirectUriFor(provider.id));
}

/** OAuth callback: checks state, stores encrypted tokens, picks the account if there is one. */
export async function completeConnect(providerId: string, code: string, state: string) {
  const provider = getProvider(providerId);
  if (!provider) throw new ConnectionError("Unknown platform.");
  const row = await prisma.oAuthState.findUnique({ where: { state } });
  if (!row || row.provider !== provider.id || row.expiresAt < new Date()) {
    throw new ConnectionError("This connection link has expired. Start again from the Connections page.");
  }
  await prisma.oAuthState.delete({ where: { state } });
  const shop = await prisma.shop.findUniqueOrThrow({ where: { id: row.shopId } });

  const tokens = await provider.exchangeCode(code, redirectUriFor(provider.id));
  const accounts = await provider.listAccounts(tokens.accessToken, tokens).catch(() => [] as AccountOption[]);
  const only = accounts.length === 1 ? accounts[0] : (provider.autoSelect?.(accounts, shop) ?? null);

  const data = {
    status: only ? "connected" : "pending",
    accessTokenEnc: encrypt(tokens.accessToken),
    refreshTokenEnc: tokens.refreshToken ? encrypt(tokens.refreshToken) : null,
    tokenExpiresAt: tokens.expiresAt ?? null,
    scopes: tokens.scopes ?? null,
    accountId: only?.id ?? null,
    accountName: only?.name ?? null,
    extra: { ...(tokens.raw ?? {}), ...(only?.extra ?? {}) } as object,
    lastError: null,
    coverageFrom: null,
  };
  const conn = await prisma.connection.upsert({
    where: { shopId_provider: { shopId: shop.id, provider: provider.id } },
    create: { shopId: shop.id, provider: provider.id, ...data },
    update: { ...data, connectedAt: new Date() },
  });
  if (only) await syncConnection(conn.id, { backfill: true }).catch(() => undefined);
  return { shop, connection: conn, needsAccount: !only, accountCount: accounts.length };
}

export async function getAccessToken(conn: Connection): Promise<string> {
  const provider = getProvider(conn.provider);
  const token = decryptOrNull(conn.accessTokenEnc);
  if (!provider || !token) throw new ConnectionError("Not connected.");
  const expiring = conn.tokenExpiresAt && conn.tokenExpiresAt.getTime() < Date.now() + 5 * 60_000;
  if (!expiring) return token;
  const refresh = decryptOrNull(conn.refreshTokenEnc);
  if (!refresh || !provider.refresh) {
    throw new ConnectionError(`${provider.label} access expired. Reconnect to keep checks running.`);
  }
  let fresh: TokenSet;
  try {
    fresh = await provider.refresh(refresh);
  } catch (err) {
    if (err instanceof PlatformHttpError && (err.auth || err.status === 400)) {
      throw new ConnectionError(`${provider.label} access was removed or expired. Reconnect to keep checks running.`);
    }
    throw err;
  }
  await prisma.connection.update({
    where: { id: conn.id },
    data: {
      accessTokenEnc: encrypt(fresh.accessToken),
      tokenExpiresAt: fresh.expiresAt ?? null,
      ...(fresh.refreshToken ? { refreshTokenEnc: encrypt(fresh.refreshToken) } : {}),
    },
  });
  return fresh.accessToken;
}

export async function listAccountsFor(conn: Connection): Promise<AccountOption[]> {
  const provider = getProvider(conn.provider);
  if (!provider) return [];
  const token = await getAccessToken(conn);
  return provider.listAccounts(token, { accessToken: token, raw: (conn.extra as Record<string, unknown>) ?? {} });
}

export async function selectAccount(shopId: string, providerId: string, accountId: string) {
  const conn = await prisma.connection.findUniqueOrThrow({
    where: { shopId_provider: { shopId, provider: providerId } },
  });
  const accounts = await listAccountsFor(conn);
  const chosen = accounts.find((a) => a.id === accountId);
  if (!chosen) throw new ConnectionError("That account is not available for this login.");
  await prisma.connection.update({
    where: { id: conn.id },
    data: {
      accountId: chosen.id,
      accountName: chosen.name,
      extra: { ...((conn.extra as object) ?? {}), ...(chosen.extra ?? {}) } as object,
      status: "connected",
      coverageFrom: null,
      lastError: null,
    },
  });
  await prisma.metricBucket.deleteMany({ where: { shopId, source: providerId } });
  await syncConnection(conn.id, { backfill: true }).catch(() => undefined);
}

export async function disconnect(shopId: string, providerId: string) {
  // Removes tokens and this platform's data. Revoking access on the
  // platform's own side stays with the merchant (linked on the page).
  await prisma.connection.deleteMany({ where: { shopId, provider: providerId } });
  await prisma.metricBucket.deleteMany({ where: { shopId, source: providerId } });
}

/** Days re-read on a regular sync. Search Console finalises data 2 to 4 days late. */
const RESYNC_DAYS: Partial<Record<string, number>> = { search_console: 6 };

/**
 * Pull counts for a connection. Backfill: 29 days + today. Regular: the last
 * 3 days + today (late conversions keep arriving for a few days).
 */
export async function syncConnection(connectionId: string, opts: { backfill?: boolean; now?: Date } = {}) {
  const conn = await prisma.connection.findUniqueOrThrow({ where: { id: connectionId }, include: { shop: true } });
  const provider = getProvider(conn.provider);
  if (!provider || conn.status !== "connected" || !conn.accountId) return;
  const today = toLocalParts(opts.now ?? new Date(), conn.shop.timezone).date;
  const from = addDays(today, opts.backfill || !conn.coverageFrom ? -29 : -(RESYNC_DAYS[conn.provider] ?? 3));
  const dates: string[] = [];
  for (let d = from; d <= today; d = addDays(d, 1)) dates.push(d);
  try {
    const token = await getAccessToken(conn);
    const counts = await provider.fetchCounts(
      token,
      { accountId: conn.accountId, extra: (conn.extra as Record<string, unknown>) ?? null, timeZone: conn.shop.timezone },
      from,
      today,
    );
    await replaceBuckets(
      conn.shopId,
      conn.provider,
      dates,
      counts.map((c) => ({ source: conn.provider, ...c })),
    );
    // Search Console: remember the last day with final data; the SEO rule checks that day.
    const newest = latestDate(counts);
    const prevExtra = (conn.extra as Record<string, unknown> | null) ?? {};
    const extra =
      conn.provider === "search_console" && newest && newest > String(prevExtra.latestDataDate ?? "")
        ? { ...prevExtra, latestDataDate: newest }
        : null;
    await prisma.connection.update({
      where: { id: conn.id },
      data: {
        lastSyncAt: new Date(),
        lastError: null,
        coverageFrom: conn.coverageFrom && conn.coverageFrom < from ? conn.coverageFrom : from,
        ...(extra ? { extra: extra as object } : {}),
      },
    });
  } catch (err) {
    const needsReconnect = err instanceof ConnectionError || (err instanceof PlatformHttpError && err.auth);
    const message = needsReconnect && !(err instanceof ConnectionError)
      ? `${provider.label} refused the saved access. Reconnect to keep checks running.`
      : String((err as Error).message ?? err).slice(0, 500);
    await prisma.connection.update({
      where: { id: conn.id },
      data: { lastError: message, ...(needsReconnect ? { status: "error" } : {}) },
    });
    throw err;
  }
}

export function isConnector(id: string): id is ConnectorId {
  return (CONNECTORS as string[]).includes(id);
}
