import type { Anomaly, Shop } from "@prisma/client";
import prisma from "../db.server";
import { adminAppUrl, buildAlertEmail, buildSlackMessage, isSlackWebhookUrl } from "../lib/alert-message";
import { decryptOrNull } from "../lib/crypto.server";
import { getPlan } from "../lib/plans";
import { deliverPush } from "./push.server";

/**
 * Email goes through Resend's HTTP API (https://resend.com). Any provider works:
 * replace sendEmail() if you prefer Postmark, SES or SMTP.
 */
export async function sendEmail(to: string, subject: string, text: string, html: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.ALERT_FROM_EMAIL;
  if (!apiKey || !from) throw new Error("Email is not configured (RESEND_API_KEY, ALERT_FROM_EMAIL)");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text, html }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Email provider returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export async function sendSlack(webhookUrl: string, body: unknown) {
  if (!isSlackWebhookUrl(webhookUrl)) throw new Error("Not a Slack incoming webhook URL");
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Slack returned ${res.status}`);
}

/** Send one message per channel covering all new anomalies, and record deliveries. */
export async function deliverAlerts(shop: Shop, anomalies: Anomaly[]) {
  if (anomalies.length === 0) return;
  const ctx = {
    shopName: shop.name || shop.domain,
    shopDomain: shop.domain,
    appUrl: adminAppUrl(shop.domain, "/app/anomalies"),
  };
  const record = (channel: string, status: string, error?: string) =>
    prisma.alertDelivery.createMany({
      data: anomalies.map((a) => ({
        shopId: shop.id,
        anomalyId: a.id,
        metricKey: a.metricKey,
        channel,
        status,
        error: error?.slice(0, 500),
      })),
    });

  const recipient = shop.alertEmail || shop.email;
  if (shop.emailAlerts && recipient) {
    const mail = buildAlertEmail(ctx, anomalies);
    try {
      await sendEmail(recipient, mail.subject, mail.text, mail.html);
      await record("email", "sent");
    } catch (err) {
      console.error("alert email failed", shop.domain, err);
      await record("email", "failed", String((err as Error).message ?? err));
    }
  }

  const webhook = decryptOrNull(shop.slackWebhookEnc);
  if (shop.slackAlerts && webhook && getPlan(shop.plan).slackAlerts) {
    try {
      await sendSlack(webhook, buildSlackMessage(ctx, anomalies));
      await record("slack", "sent");
    } catch (err) {
      console.error("slack alert failed", shop.domain, err);
      await record("slack", "failed", String((err as Error).message ?? err));
    }
  }

  // Phase 5: paired phones with notifications on (mobile app).
  try {
    const push = await deliverPush(shop, anomalies);
    if (push) {
      if (push.sent > 0) await record("push", "sent");
      else await record("push", "failed", push.errors.join("; ") || "No phone accepted the notification");
    }
  } catch (err) {
    console.error("push alert failed", shop.domain, err);
    await record("push", "failed", String((err as Error).message ?? err));
  }
}
