import type { LoaderFunctionArgs } from "react-router";
import { adminAppUrl } from "../lib/alert-message";
import { completeConnect, ConnectionError, isConnector } from "../services/connectors/connections.server";

/**
 * Return point for GA4, Google Ads, Meta, TikTok and Search Console approval screens.
 * Runs outside Shopify admin (top-level window), so it authenticates with the
 * one-time state created when the merchant pressed Connect.
 */
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const provider = params.provider ?? "";
  // Google and Meta use ?code=, TikTok uses ?auth_code=
  const code = url.searchParams.get("code") || url.searchParams.get("auth_code");
  const state = url.searchParams.get("state");
  if (!isConnector(provider) || !state) return page("This link is not valid.");
  // Google and Meta send ?error=access_denied when the merchant cancels.
  if (!code) return page("The connection was cancelled on the platform's approval screen. You can start again from the Connections page.");
  try {
    const { shop, needsAccount } = await completeConnect(provider, code, state);
    const next = adminAppUrl(shop.domain, `/app/connections?${needsAccount ? `select=${provider}` : `connected=${provider}`}`);
    return Response.redirect(next, 302);
  } catch (err) {
    console.error("oauth callback failed", provider, err);
    return page(
      err instanceof ConnectionError
        ? err.message
        : "The platform did not accept the connection. Go back to the Connections page and try again.",
    );
  }
};

function page(message: string) {
  const html = `<!doctype html><meta charset="utf-8"><title>Store Anomaly Tracker</title>
<body style="font-family:Inter,-apple-system,sans-serif;background:#F6F8F9;color:#0B1F2A;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="background:#fff;border:1px solid #D5DEE4;border-radius:10px;padding:24px;max-width:420px">
<h1 style="font-size:18px;margin:0 0 8px">Connection not completed</h1><p style="font-size:14px;margin:0">${message.replace(/[<>&]/g, "")}</p></div></body>`;
  return new Response(html, { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } });
}
