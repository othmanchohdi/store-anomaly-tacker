import type { LoaderFunctionArgs } from "react-router";
import { parseLimit, parseStatusFilter } from "../lib/client-views";
import { NO_STORE, requireApiClient } from "../services/client-auth.server";
import { listAnomalies } from "../services/client-data.server";

/** GET /api/v1/anomalies?status=open|resolved|all&limit=20&cursor=... (newest first) */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireApiClient(request);
  const url = new URL(request.url);
  const page = await listAnomalies(shop, {
    status: parseStatusFilter(url.searchParams.get("status")),
    limit: parseLimit(url.searchParams.get("limit")),
    cursor: url.searchParams.get("cursor"),
  });
  return Response.json(page, { headers: NO_STORE });
};
