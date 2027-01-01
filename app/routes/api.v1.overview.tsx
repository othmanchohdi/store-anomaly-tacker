import type { LoaderFunctionArgs } from "react-router";
import { NO_STORE, requireApiClient } from "../services/client-auth.server";
import { getOverview } from "../services/client-data.server";

/** GET /api/v1/overview: health headline, metric tiles, latest open anomalies. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireApiClient(request);
  return Response.json(await getOverview(shop), { headers: NO_STORE });
};
