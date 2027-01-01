import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { recordChange } from "../services/changes.server";

/**
 * themes/publish and themes/update (Phase 2 change history, needs read_themes).
 * The payload names the theme; Shopify does not say who made the change.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, webhookId } = await authenticate.webhook(request);
  const row = await db.shop.findUnique({ where: { domain: shop }, select: { id: true } });
  if (!row) return new Response();
  const p = payload as { id?: number; name?: string; role?: string; updated_at?: string; admin_graphql_api_id?: string };
  const t = String(topic).toLowerCase().replace("_", "/");
  const isPublish = t.includes("publish");
  // A themes/update for an unpublished theme is an edit in the editor or code, not a live change.
  if (!isPublish && p.role && p.role !== "main") return new Response();
  const occurredAt = p.updated_at ? new Date(p.updated_at) : new Date();
  await recordChange(row.id, {
    kind: isPublish ? "theme_published" : "theme_updated",
    source: "webhook",
    occurredAt,
    subject: p.name ?? null,
    subjectId: p.admin_graphql_api_id ?? (p.id ? `gid://shopify/OnlineStoreTheme/${p.id}` : null),
    dedupeKey: `${isPublish ? "theme_published" : "theme_updated"}:${p.admin_graphql_api_id ?? `gid://shopify/OnlineStoreTheme/${p.id}`}:${p.updated_at ? occurredAt.toISOString() : webhookId}`,
  });
  return new Response();
};
