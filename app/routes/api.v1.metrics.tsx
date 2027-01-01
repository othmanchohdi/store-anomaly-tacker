import type { LoaderFunctionArgs } from "react-router";
import { parseLimit } from "../lib/client-views";
import { NO_STORE, requireApiClient } from "../services/client-auth.server";
import { getDailyMetrics } from "../services/client-data.server";

/** GET /api/v1/metrics?days=14 (1 to 35): daily sessions, funnel steps, orders and rates. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireApiClient(request);
  const days = parseLimit(new URL(request.url).searchParams.get("days"), 14, 35);
  return Response.json(await getDailyMetrics(shop, days), { headers: NO_STORE });
};
