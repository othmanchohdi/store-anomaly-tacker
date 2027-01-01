/**
 * Alert email and Slack message content (pure, unit-tested).
 */
import { signedPct } from "./engine/copy";

export interface AlertItem {
  title: string;
  severity: string;
  category: string;
  likelyCause: string;
  nextCheck: string;
  change?: number | null;
}

export interface AlertContext {
  shopName: string;
  shopDomain: string;
  appUrl: string; // link to the app in Shopify admin
}

const badge = (a: AlertItem) =>
  a.category === "tracking" ? "Tracking" : a.severity === "critical" ? "Critical" : "Warning";

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function buildAlertEmail(ctx: AlertContext, items: AlertItem[]) {
  const first = items[0];
  const subject =
    items.length === 1
      ? `[${badge(first)}] ${first.title} · ${ctx.shopName}`
      : `${items.length} new anomalies on ${ctx.shopName}`;

  const text = [
    `Store Anomaly Tracker found ${items.length === 1 ? "an anomaly" : `${items.length} anomalies`} on ${ctx.shopDomain}.`,
    "",
    ...items.flatMap((a) => [
      `${badge(a)}: ${a.title}${a.change != null ? ` (${signedPct(a.change)})` : ""}`,
      a.likelyCause,
      a.nextCheck,
      "",
    ]),
    `Open the app: ${ctx.appUrl}`,
    "",
    "Anomaly Tracker is read-only in this phase. It never changes your store, ads or pixels.",
    "You get at most one alert per metric every 24 hours. Change alert settings in the app under Settings.",
  ].join("\n");

  const tone = (a: AlertItem) =>
    a.category === "tracking" ? "#005BD3" : a.severity === "critical" ? "#B43A1E" : "#9A6200";
  const html = `<!doctype html><html><body style="margin:0;background:#F6F8F9;font-family:Inter,-apple-system,Segoe UI,Roboto,sans-serif;color:#0B1F2A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#FFFFFF;border:1px solid #D5DEE4;border-radius:10px">
<tr><td style="padding:24px 24px 8px"><div style="font-size:13px;color:#0E7C7B;font-weight:600">Store Anomaly Tracker</div>
<h1 style="font-size:18px;margin:8px 0 4px">${escapeHtml(items.length === 1 ? first.title : `${items.length} new anomalies`)}</h1>
<div style="font-size:13px;color:#4A5A66">${escapeHtml(ctx.shopDomain)}</div></td></tr>
${items
  .map(
    (a) => `<tr><td style="padding:12px 24px"><div style="border:1px solid #D5DEE4;border-radius:10px;padding:16px">
<span style="display:inline-block;font-size:12px;font-weight:600;color:${tone(a)};border:1px solid ${tone(a)};border-radius:999px;padding:2px 8px">${badge(a)}</span>
<div style="font-size:15px;font-weight:600;margin:8px 0">${escapeHtml(a.title)}</div>
<div style="font-size:14px;margin-bottom:6px">${escapeHtml(a.likelyCause)}</div>
<div style="font-size:14px;color:#4A5A66">${escapeHtml(a.nextCheck)}</div></div></td></tr>`,
  )
  .join("")}
<tr><td style="padding:12px 24px 24px"><a href="${escapeHtml(ctx.appUrl)}" style="display:inline-block;background:#0B1F2A;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;padding:10px 16px;border-radius:8px">Open Anomaly Tracker</a>
<p style="font-size:12px;color:#4A5A66;margin-top:16px">Anomaly Tracker is read-only in this phase. It never changes your store, ads or pixels. You get at most one alert per metric every 24 hours.</p></td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}

export function buildSlackMessage(ctx: AlertContext, items: AlertItem[]) {
  return {
    text: `${items.length === 1 ? items[0].title : `${items.length} new anomalies`} · ${ctx.shopName}`,
    blocks: [
      {
        type: "header",
        text: { type: "plain_text", text: `Store Anomaly Tracker · ${ctx.shopName}`.slice(0, 150) },
      },
      ...items.map((a) => ({
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*${badge(a)}: ${a.title}*\n${a.likelyCause}\n${a.nextCheck}`.slice(0, 2900),
        },
      })),
      {
        type: "actions",
        elements: [{ type: "button", text: { type: "plain_text", text: "Open the app" }, url: ctx.appUrl }],
      },
    ],
  };
}

/** Slack incoming webhook URLs only (prevents using the field to call other hosts). */
export function isSlackWebhookUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "hooks.slack.com" && u.pathname.startsWith("/services/");
  } catch {
    return false;
  }
}

/** Link to the embedded app inside Shopify admin. */
export function adminAppUrl(shopDomain: string, path = ""): string {
  const handle = shopDomain.replace(/\.myshopify\.com$/, "");
  const appHandle = process.env.SHOPIFY_APP_HANDLE || process.env.SHOPIFY_API_KEY || "";
  return `https://admin.shopify.com/store/${handle}/apps/${appHandle}${path}`;
}
