import prisma from "../db.server";
import { authenticate } from "../shopify.server";
import { refreshShopDetails } from "./install.server";

/**
 * Authenticates an embedded request (Shopify session token) and returns the
 * store's row. There is no separate app login: Shopify admin is the login.
 */
export async function requireShop(request: Request) {
  const ctx = await authenticate.admin(request);
  let shop = await prisma.shop.findUnique({ where: { domain: ctx.session.shop } });
  if (!shop || shop.uninstalledAt) {
    shop = await refreshShopDetails(ctx.session.shop, ctx.admin);
  }
  return { ...ctx, shop };
}
