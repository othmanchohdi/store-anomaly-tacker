import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { cleanLabel, isExpoPushToken } from "../lib/client-auth";
import { CLIENT_API_VERSION } from "../lib/client-views";
import {
  NO_STORE,
  jsonError,
  releasePushToken,
  requireApiClient,
  revokeClientSession,
} from "../services/client-auth.server";

/**
 * GET    /api/v1/me   this phone's pairing and notification settings
 * PATCH  /api/v1/me   { pushToken?: string|null, pushAlerts?: boolean, deviceName?: string }
 * DELETE /api/v1/me   unlink this phone (the token stops working)
 */
function view(client: Awaited<ReturnType<typeof requireApiClient>>) {
  const { session, shop } = client;
  return {
    apiVersion: CLIENT_API_VERSION,
    shop: { domain: shop.domain, name: shop.name || shop.domain },
    device: {
      id: session.id,
      label: session.label,
      platform: session.platform,
      pushAlerts: session.pushAlerts,
      pushRegistered: !!session.pushToken,
      pairedAt: session.createdAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
    },
  };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const client = await requireApiClient(request);
  return Response.json(view(client), { headers: NO_STORE });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const client = await requireApiClient(request);
  if (request.method === "DELETE") {
    await revokeClientSession(client.shop.id, client.session.id);
    return new Response(null, { status: 204, headers: NO_STORE });
  }
  if (request.method !== "PATCH" && request.method !== "POST") {
    return jsonError(405, "method_not_allowed", "Use GET, PATCH or DELETE.");
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, "bad_request", "Send JSON.");
  }
  const data: { pushToken?: string | null; pushAlerts?: boolean; label?: string } = {};
  const pushToken: unknown = body.pushToken;
  if (pushToken === null) data.pushToken = null;
  else if (pushToken !== undefined) {
    if (!isExpoPushToken(pushToken)) return jsonError(400, "bad_push_token", "Not an Expo push token.");
    data.pushToken = pushToken;
  }
  if (typeof body.pushAlerts === "boolean") data.pushAlerts = body.pushAlerts;
  const label = cleanLabel(body.deviceName);
  if (label) data.label = label;

  const session = await prisma.clientSession.update({ where: { id: client.session.id }, data });
  if (data.pushToken) await releasePushToken(data.pushToken, session.id);
  return Response.json(view({ session, shop: client.shop }), { headers: NO_STORE });
};
