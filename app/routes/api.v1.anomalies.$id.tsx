import type { LoaderFunctionArgs } from "react-router";
import { NO_STORE, jsonError, requireApiClient } from "../services/client-auth.server";
import { getAnomaly } from "../services/client-data.server";

/** GET /api/v1/anomalies/:id: one anomaly and the alerts sent for it. */
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireApiClient(request);
  const result = params.id ? await getAnomaly(shop, params.id) : null;
  if (!result) return jsonError(404, "not_found", "This anomaly doesn't exist for your store.");
  return Response.json(result, { headers: NO_STORE });
};
