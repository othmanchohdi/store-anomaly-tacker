import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

/**
 * Alerts stop at once. Tokens for ad platforms are deleted now; metric data is
 * kept until Shopify's shop/redact webhook (about 48 hours later) or the
 * 30-day retention purge, whichever comes first.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);
  await db.session.deleteMany({ where: { shop } });
  const row = await db.shop.findUnique({ where: { domain: shop } });
  if (row) {
    await db.$transaction([
      db.shop.update({
        where: { id: row.id },
        data: { uninstalledAt: new Date(), plan: "FREE", subscriptionId: null, webPixelId: null },
      }),
      db.connection.updateMany({
        where: { shopId: row.id },
        data: { status: "disconnected", accessTokenEnc: null, refreshTokenEnc: null },
      }),
      // Phase 4-5: the online dashboard and paired phones lose access at once.
      db.clientSession.updateMany({
        where: { shopId: row.id, revokedAt: null },
        data: { revokedAt: new Date(), pushToken: null },
      }),
      db.accessCode.deleteMany({ where: { shopId: row.id } }),
    ]);
  }
  return new Response();
};
