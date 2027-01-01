import prisma from "../db.server";
import type { AdminGraphql } from "../shopify.server";
import { randomToken } from "../lib/crypto.server";
import { safeTimeZone, toLocalParts } from "../lib/time";
import { recordChange } from "./changes.server";
import { gql } from "./gql.server";
import { backfillDates, syncOrders } from "./orders.server";
import { backfillShopifyAnalytics, shopifyqlEnabled } from "./shopifyql.server";

const SHOP_QUERY = `#graphql
  query AnomalyShop {
    shop { name email contactEmail currencyCode ianaTimezone myshopifyDomain primaryDomain { host } }
  }`;

export async function refreshShopDetails(domain: string, admin: AdminGraphql) {
  const data: any = await gql(admin, SHOP_QUERY);
  const s = data.shop;
  return prisma.shop.upsert({
    where: { domain },
    create: {
      domain,
      name: s.name,
      email: s.contactEmail || s.email,
      currency: s.currencyCode,
      timezone: safeTimeZone(s.ianaTimezone),
      storefrontDomain: s.primaryDomain?.host ?? null,
      ingestKey: randomToken(24),
    },
    update: {
      name: s.name,
      email: s.contactEmail || s.email,
      currency: s.currencyCode,
      timezone: safeTimeZone(s.ianaTimezone),
      storefrontDomain: s.primaryDomain?.host ?? null,
      uninstalledAt: null,
    },
  });
}

/** Connect the app pixel (extensions/anomaly-pixel) to the store with its secret key. */
export async function ensureWebPixel(admin: AdminGraphql, shop: { id: string; domain: string; ingestKey: string }) {
  const appUrl = (process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
  const settings = { ingestKey: shop.ingestKey, endpoint: `${appUrl}/api/pixel`, shop: shop.domain };

  const created: any = await gql(
    admin,
    `#graphql
    mutation AnomalyPixelCreate($webPixel: WebPixelInput!) {
      webPixelCreate(webPixel: $webPixel) { userErrors { field message code } webPixel { id } }
    }`,
    { webPixel: { settings } },
  );
  let id: string | undefined = created.webPixelCreate.webPixel?.id;
  const errors = created.webPixelCreate.userErrors as { code: string; message: string }[];
  if (!id && errors.some((e) => e.code === "TAKEN")) {
    // Already connected (reinstall): update settings so the key and URL are current.
    const existing: any = await gql(admin, `#graphql
    query AnomalyPixel { webPixel { id } }`);
    id = existing.webPixel?.id;
    if (id) {
      const updated: any = await gql(
        admin,
        `#graphql
        mutation AnomalyPixelUpdate($id: ID!, $webPixel: WebPixelInput!) {
          webPixelUpdate(id: $id, webPixel: $webPixel) { userErrors { field message code } }
        }`,
        { id, webPixel: { settings } },
      );
      const ue = updated.webPixelUpdate.userErrors;
      if (ue?.length) throw new Error(`webPixelUpdate: ${ue.map((e: any) => e.message).join("; ")}`);
    }
  } else if (!id) {
    throw new Error(`webPixelCreate: ${errors.map((e) => e.message).join("; ")}`);
  }
  await prisma.shop.update({ where: { id: shop.id }, data: { webPixelId: id ?? null } });
  if (id) {
    // Change history (Phase 2): the app (re)connected its own pixel.
    await recordChange(shop.id, {
      kind: "pixel_connected",
      source: "app",
      occurredAt: new Date(),
      subject: "Anomaly Tracker app pixel",
      subjectId: id,
      actor: "Anomaly Tracker",
      dedupeKey: `pixel_connected:${id}:${new Date().toISOString().slice(0, 13)}`,
    }).catch(() => undefined);
  }
  return id;
}

/** Pull 28 days of order history so the first baseline is ready on day one. */
export async function runBackfill(shopId: string, admin: AdminGraphql) {
  const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
  await prisma.shop.update({ where: { id: shopId }, data: { backfillStatus: "running", backfillError: null } });
  try {
    const today = toLocalParts(new Date(), shop.timezone).date;
    const dates = backfillDates(today);
    const results = await syncOrders(admin, shop, dates);
    const firstComplete = results.find((r) => r.complete)?.date ?? today;
    let analyticsFrom: string | null = null;
    if (shopifyqlEnabled()) {
      analyticsFrom = await backfillShopifyAnalytics(admin, shop, dates).catch((err) => {
        console.error("ShopifyQL backfill failed", shop.domain, err);
        return null;
      });
    }
    await prisma.shop.update({
      where: { id: shopId },
      data: {
        backfillStatus: "done",
        ordersCoverageFrom: shop.ordersCoverageFrom && shop.ordersCoverageFrom < firstComplete ? shop.ordersCoverageFrom : firstComplete,
        ...(analyticsFrom ? { analyticsCoverageFrom: analyticsFrom } : {}),
      },
    });
  } catch (err) {
    console.error("Backfill failed", shop.domain, err);
    await prisma.shop.update({
      where: { id: shopId },
      data: { backfillStatus: "failed", backfillError: String((err as Error).message ?? err).slice(0, 500) },
    });
  }
}

/** afterAuth hook: record the store, connect the pixel, start the backfill. */
export async function onAppInstalled(domain: string, admin: AdminGraphql) {
  const shop = await refreshShopDetails(domain, admin);
  try {
    await ensureWebPixel(admin, shop);
  } catch (err) {
    // Not fatal: the Overview page shows the pixel as not connected and retries.
    console.error("Web pixel setup failed", domain, err);
  }
  if (shop.backfillStatus === "pending" || shop.backfillStatus === "failed") {
    await runBackfill(shop.id, admin);
  }
}
