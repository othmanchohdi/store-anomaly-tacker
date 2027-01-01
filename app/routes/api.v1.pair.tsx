import type { ActionFunctionArgs } from "react-router";
import { cleanLabel, isExpoPushToken, isPairingCodeShape } from "../lib/client-auth";
import { NO_STORE, jsonError, redeemAccessCode } from "../services/client-auth.server";

/**
 * POST /api/v1/pair  (public)
 * Body: { "code": "ABCD-EFGH", "deviceName"?: string, "platform"?: "ios"|"android", "pushToken"?: string }
 * Trades the 8-character code shown in the embedded app for a session token.
 * Codes are one-time and last 10 minutes.
 */
export const loader = () => jsonError(405, "method_not_allowed", "Use POST.");

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") return jsonError(405, "method_not_allowed", "Use POST.");
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonError(400, "bad_request", "Send JSON.");
  }
  const code = typeof body.code === "string" ? body.code : "";
  if (!isPairingCodeShape(code)) {
    return jsonError(400, "bad_code", "Enter the 8-character code shown in Anomaly Tracker in Shopify admin.");
  }
  const pushToken: unknown = body.pushToken;
  const platform = body.platform === "ios" || body.platform === "android" ? body.platform : null;
  const result = await redeemAccessCode("mobile", code, {
    label: cleanLabel(body.deviceName) ?? "Phone",
    platform,
    pushToken: isExpoPushToken(pushToken) ? pushToken : null,
  });
  if (!result) {
    return jsonError(
      400,
      "code_not_valid",
      "That code didn't work. It may have expired or been used already. Get a new one in Anomaly Tracker in Shopify admin.",
    );
  }
  return Response.json(
    {
      token: result.token,
      expiresAt: result.session.expiresAt.toISOString(),
      shop: { domain: result.shop.domain, name: result.shop.name || result.shop.domain },
    },
    { headers: NO_STORE },
  );
};
