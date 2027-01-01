import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { safeTimeZone } from "../lib/time";

/** Keeps the store's name, currency and time zone current (buckets use local time). */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const p = payload as { name?: string; currency?: string; iana_timezone?: string; email?: string; customer_email?: string };
  await db.shop.updateMany({
    where: { domain: shop },
    data: {
      ...(p.name ? { name: p.name } : {}),
      ...(p.currency ? { currency: p.currency } : {}),
      ...(p.iana_timezone ? { timezone: safeTimeZone(p.iana_timezone) } : {}),
      ...(p.customer_email || p.email ? { email: p.customer_email || p.email } : {}),
    },
  });
  return new Response();
};
