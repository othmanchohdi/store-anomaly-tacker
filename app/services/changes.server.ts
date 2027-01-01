import type { Prisma } from "@prisma/client";
import prisma from "../db.server";
import { themeChangeFromPoll } from "../lib/diagnosis/changes";
import type { ChangeEventView, ChangeKind } from "../lib/diagnosis/types";
import type { AdminGraphql } from "../shopify.server";
import { gql } from "./gql.server";

export interface NewChange {
  kind: ChangeKind;
  source: ChangeEventView["source"];
  occurredAt: Date;
  subject?: string | null;
  subjectId?: string | null;
  actor?: string | null;
  detail?: Record<string, unknown>;
  /** Same key = same change (webhook retries, a poll that sees a change a webhook already sent). */
  dedupeKey: string;
}

export async function recordChange(shopId: string, c: NewChange) {
  await prisma.changeEvent.upsert({
    where: { shopId_dedupeKey: { shopId, dedupeKey: c.dedupeKey } },
    create: {
      shopId,
      kind: c.kind,
      source: c.source,
      occurredAt: c.occurredAt,
      subject: c.subject ?? null,
      subjectId: c.subjectId ?? null,
      actor: c.actor ?? null,
      detail: (c.detail ?? undefined) as Prisma.InputJsonValue | undefined,
      dedupeKey: c.dedupeKey,
    },
    // A later source can add detail (the poll knows the previous theme; the webhook doesn't).
    update: c.detail ? { detail: c.detail as Prisma.InputJsonValue } : {},
  });
}

const LIVE_THEME_QUERY = `#graphql
  query AnomalyLiveTheme {
    themes(first: 1, roles: [MAIN]) { nodes { id name updatedAt } }
  }`;

/** Needs read_themes. Records theme publishes and edits that no webhook reported. */
export async function pollLiveTheme(
  admin: AdminGraphql,
  shop: { id: string; liveThemeId: string | null; liveThemeUpdatedAt: string | null },
  now = new Date(),
) {
  const data: any = await gql(admin, LIVE_THEME_QUERY);
  const t = data?.themes?.nodes?.[0];
  if (!t?.id) return null;
  const change = themeChangeFromPoll({ id: shop.liveThemeId, updatedAt: shop.liveThemeUpdatedAt }, t);
  if (change) {
    await recordChange(shop.id, {
      kind: change.kind,
      source: "poll",
      occurredAt: new Date(change.occurredAt),
      subject: change.subject,
      subjectId: t.id,
      ...(change.kind === "theme_published" && shop.liveThemeId ? { detail: { previousThemeId: shop.liveThemeId } } : {}),
      dedupeKey: `${change.kind}:${t.id}:${new Date(t.updatedAt).toISOString()}`,
    });
  }
  await prisma.shop.update({
    where: { id: shop.id },
    data: { liveThemeId: t.id, liveThemeUpdatedAt: t.updatedAt, lastThemePollAt: now },
  });
  return change;
}

/**
 * App installs and updates from the Admin API events feed.
 * TODO(verify): which apps' install and update events the events query
 * returns to a third-party app, and whether the actor is included. Off
 * unless ENABLE_EVENTS_API=true.
 */
export async function pollAppEvents(admin: AdminGraphql, shopId: string, since: Date) {
  if (process.env.ENABLE_EVENTS_API !== "true") return 0;
  const data: any = await gql(
    admin,
    `#graphql
    query AnomalyEvents($query: String!) {
      events(first: 50, query: $query, sortKey: CREATED_AT, reverse: true) {
        nodes { id createdAt message ... on BasicEvent { action subjectType appTitle } }
      }
    }`,
    { query: `created_at:>'${since.toISOString()}'` },
  );
  let n = 0;
  for (const e of data?.events?.nodes ?? []) {
    const action = String(e.action ?? "").toLowerCase();
    const kind: ChangeKind | null = /install/.test(action) && !/uninstall/.test(action)
      ? "app_installed"
      : /uninstall/.test(action)
        ? "app_uninstalled"
        : /update/.test(action) && /app/i.test(String(e.subjectType ?? ""))
          ? "app_updated"
          : null;
    if (!kind) continue;
    await recordChange(shopId, {
      kind,
      source: "events_api",
      occurredAt: new Date(e.createdAt),
      subject: e.appTitle ?? null,
      detail: { message: String(e.message ?? "").slice(0, 300) },
      dedupeKey: `event:${e.id}`,
    });
    n++;
  }
  return n;
}

export async function recentChanges(shopId: string, since: Date): Promise<ChangeEventView[]> {
  const rows = await prisma.changeEvent.findMany({
    where: { shopId, occurredAt: { gte: since } },
    orderBy: { occurredAt: "desc" },
    take: 200,
  });
  return rows.map((r) => ({
    kind: r.kind as ChangeKind,
    occurredAt: r.occurredAt.toISOString(),
    subject: r.subject,
    actor: r.actor,
    source: r.source as ChangeEventView["source"],
  }));
}
