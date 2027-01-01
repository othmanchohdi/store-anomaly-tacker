import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { deleteShopData } from "../services/cron.server";

/**
 * Mandatory privacy webhooks for public apps.
 * The app stores no customer personal data (only hourly counts and order
 * creation times), so customer requests need no data changes.
 * shop/redact arrives about 48 hours after uninstall: all store data is deleted.
 * NOTE: this is sooner than the README's "data is deleted 30 days after
 * uninstall". Shopify requires deletion on shop/redact, so this wins.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop } = await authenticate.webhook(request);
  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
    case "CUSTOMERS_REDACT":
      // No customer personal data is stored.
      break;
    case "SHOP_REDACT":
      await deleteShopData(shop);
      break;
    default:
      return new Response("Unhandled topic", { status: 404 });
  }
  return new Response();
};
