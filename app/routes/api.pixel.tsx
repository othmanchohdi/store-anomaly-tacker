import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { parsePixelPayload } from "../lib/pixel-payload";
import { ingestPixelEvents } from "../services/pixel.server";

/**
 * Receives funnel events from the app pixel (extensions/anomaly-pixel).
 * The pixel runs in Shopify's sandbox and sends text/plain beacons, so there
 * is no CORS preflight. Each request carries the store domain and its secret
 * ingest key; anything else is rejected. No customer data is accepted.
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

export const loader = async (_args: LoaderFunctionArgs) =>
  new Response(null, { status: 405, headers: CORS });

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: CORS });
  const payload = parsePixelPayload(await request.text());
  if (!payload) return new Response(null, { status: 400, headers: CORS });
  try {
    const result = await ingestPixelEvents(payload);
    const status = result === "ok" || result === "empty" ? 204 : result === "rate_limited" ? 429 : 403;
    return new Response(null, { status, headers: CORS });
  } catch (err) {
    console.error("pixel ingest failed", err);
    return new Response(null, { status: 500, headers: CORS });
  }
};
