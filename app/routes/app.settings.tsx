import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { adminAppUrl, buildAlertEmail, isSlackWebhookUrl } from "../lib/alert-message";
import { decryptOrNull, encrypt } from "../lib/crypto.server";
import { DEFAULT_THRESHOLDS, resolveThresholds } from "../lib/engine/thresholds";
import { getPlan } from "../lib/plans";
import { requireShop } from "../services/context.server";
import { sendEmail, sendSlack } from "../services/alerts.server";
import { buildSlackMessage } from "../lib/alert-message";

const PCT_FIELDS = [
  { key: "addToCartDrop", label: "Add-to-cart drop" },
  { key: "reachedCheckoutDrop", label: "Reached-checkout drop" },
  { key: "conversionDrop", label: "Conversion drop" },
  { key: "pixelEventDrop", label: "Pixel or platform event drop" },
] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const plan = getPlan(shop.plan);
  const t = resolveThresholds(shop.thresholds);
  return {
    aiProvider: shop.aiProvider,
    emailAlerts: shop.emailAlerts,
    alertEmail: shop.alertEmail ?? "",
    defaultEmail: shop.email ?? "",
    slackAlerts: shop.slackAlerts,
    slackConfigured: !!decryptOrNull(shop.slackWebhookEnc),
    slackAllowed: plan.slackAlerts,
    plan: { name: plan.name, isFree: plan.id === "FREE", adAccounts: plan.maxAdAccounts, frequency: plan.checkFrequency },
    pct: PCT_FIELDS.map((f) => ({ ...f, value: Math.round(t[f.key] * 100), def: Math.round(DEFAULT_THRESHOLDS[f.key] * 100) })),
    minSessions: t.minSessionsPerDay,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await requireShop(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "save");
  const plan = getPlan(shop.plan);

  if (intent === "test-alert") {
    const sample = [
      {
        title: "Test alert: Add-to-cart rate dropped 27%",
        severity: "critical",
        category: "storefront",
        likelyCause: "This is a test. Real alerts name the likely cause here.",
        nextCheck: "Next check: nothing to do, this is only a test.",
        change: -0.27,
      },
    ];
    const ctx = { shopName: shop.name || shop.domain, shopDomain: shop.domain, appUrl: adminAppUrl(shop.domain, "/app") };
    const sent: string[] = [];
    try {
      const to = shop.alertEmail || shop.email;
      if (shop.emailAlerts && to) {
        const m = buildAlertEmail(ctx, sample);
        await sendEmail(to, m.subject, m.text, m.html);
        sent.push(`email to ${to}`);
      }
      const hook = decryptOrNull(shop.slackWebhookEnc);
      if (shop.slackAlerts && hook && plan.slackAlerts) {
        await sendSlack(hook, buildSlackMessage(ctx, sample));
        sent.push("Slack");
      }
    } catch (err) {
      return { error: `The test alert did not go out: ${(err as Error).message}` };
    }
    return sent.length ? { ok: `Test alert sent by ${sent.join(" and ")}.` } : { error: "No alert channel is turned on." };
  }

  const errors: string[] = [];
  const thresholds: Record<string, number> = {};
  for (const f of PCT_FIELDS) {
    const n = Number(form.get(f.key));
    if (!Number.isFinite(n) || n < 1 || n > 95) errors.push(`${f.label} must be between 1 and 95%.`);
    else thresholds[f.key] = n / 100;
  }
  const minSessions = Number(form.get("minSessionsPerDay"));
  if (!Number.isInteger(minSessions) || minSessions < 10 || minSessions > 100000) {
    errors.push("Minimum sessions per day must be a whole number from 10 to 100,000.");
  } else thresholds.minSessionsPerDay = minSessions;

  const alertEmail = String(form.get("alertEmail") ?? "").trim();
  if (alertEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(alertEmail)) errors.push("Enter a valid email address.");

  const slackUrl = String(form.get("slackWebhookUrl") ?? "").trim();
  if (slackUrl && !isSlackWebhookUrl(slackUrl)) errors.push("The Slack address must be an incoming webhook URL (https://hooks.slack.com/services/...).");

  const aiProvider = form.get("aiProvider") === "chatgpt" ? "chatgpt" : "claude";
  if (errors.length) return { error: errors.join(" ") };

  const existing = (shop.thresholds as Record<string, number> | null) ?? {};
  await prisma.shop.update({
    where: { id: shop.id },
    data: {
      aiProvider,
      emailAlerts: form.get("emailAlerts") === "on",
      alertEmail: alertEmail || null,
      slackAlerts: plan.slackAlerts && form.get("slackAlerts") === "on",
      ...(slackUrl ? { slackWebhookEnc: encrypt(slackUrl) } : {}),
      ...(form.get("clearSlack") === "on" ? { slackWebhookEnc: null, slackAlerts: false } : {}),
      thresholds: { ...existing, ...thresholds },
    },
  });
  return { ok: "Settings saved." };
};

export default function Settings() {
  const d = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const saving = nav.state !== "idle";
  const tester = useFetcher<typeof action>();
  const testResult = tester.data;

  return (
    <s-page heading="Settings">
      <Form method="post">
        <input type="hidden" name="intent" value="save" />
        <s-stack direction="block" gap="base">
          <s-text color="subdued">This store</s-text>
          {result && "ok" in result ? <s-banner tone="success">{result.ok}</s-banner> : null}
          {result && "error" in result ? <s-banner tone="critical">{result.error}</s-banner> : null}

          <s-section heading="AI model">
            <s-choice-list
              name="aiProvider"
              label="Model provider"
              details="Choose the model that writes diagnoses and fix steps. Diagnoses arrive in Phase 2; checks themselves never depend on the model."
              values={[d.aiProvider]}
            >
              <s-choice value="claude">Claude</s-choice>
              <s-choice value="chatgpt">ChatGPT</s-choice>
            </s-choice-list>
          </s-section>

          <s-section heading="Alert channels">
            <s-stack direction="block" gap="base">
              <s-checkbox name="emailAlerts" label="Email" defaultChecked={d.emailAlerts} />
              <s-email-field
                name="alertEmail"
                label="Send alerts to"
                placeholder={d.defaultEmail || "you@example.com"}
                details={d.defaultEmail ? `Leave empty to use the store email (${d.defaultEmail}).` : undefined}
                defaultValue={d.alertEmail}
              />
              <s-checkbox
                name="slackAlerts"
                label="Slack"
                defaultChecked={d.slackAlerts}
                disabled={!d.slackAllowed}
                details={d.slackAllowed ? undefined : "Slack alerts are part of the Growth and Agency plans."}
              />
              {d.slackAllowed ? (
                <>
                  <s-url-field
                    name="slackWebhookUrl"
                    label="Slack incoming webhook URL"
                    placeholder={d.slackConfigured ? "Saved. Paste a new URL to replace it." : "https://hooks.slack.com/services/..."}
                  />
                  {d.slackConfigured ? <s-checkbox name="clearSlack" label="Remove the saved Slack webhook" /> : null}
                </>
              ) : null}
              <s-checkbox name="sms" label="SMS (Phase 2)" disabled />
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-button
                  onClick={() => tester.submit({ intent: "test-alert" }, { method: "post" })}
                  {...(tester.state !== "idle" ? { loading: true } : {})}
                >
                  Send a test alert
                </s-button>
                <s-text color="subdued">Uses the saved settings. Save first if you changed them.</s-text>
              </s-stack>
              {testResult && "ok" in testResult ? <s-banner tone="success">{testResult.ok}</s-banner> : null}
              {testResult && "error" in testResult ? <s-banner tone="critical">{testResult.error}</s-banner> : null}
            </s-stack>
          </s-section>

          <s-section heading="Alert thresholds">
            <s-paragraph color="subdued">These defaults apply to this store.</s-paragraph>
            <s-grid gridTemplateColumns="repeat(2, 1fr)" gap="base">
              {d.pct.map((f) => (
                <s-number-field
                  key={f.key}
                  name={f.key}
                  label={f.label}
                  suffix="%"
                  min={1}
                  max={95}
                  step={1}
                  defaultValue={String(f.value)}
                  details={`Default ${f.def}%`}
                />
              ))}
              <s-number-field
                name="minSessionsPerDay"
                label="Minimum sessions per day"
                min={10}
                step={10}
                defaultValue={String(d.minSessions)}
                details="Default 100. Below this, rules do not run."
              />
            </s-grid>
          </s-section>

          <s-section heading="Billing and trial">
            <s-paragraph>
              {`Current plan: ${d.plan.name} (1 store, ${Number.isFinite(d.plan.adAccounts) ? d.plan.adAccounts : "unlimited"} ad account${d.plan.adAccounts === 1 ? "" : "s"}, ${d.plan.frequency} check${d.plan.isFree ? ", no AI diagnoses" : ""}).`}
              {d.plan.isFree ? " Start a 7-day trial of any paid plan to unlock more." : ""}
            </s-paragraph>
            <s-button href="/app/plans">Choose a plan</s-button>
          </s-section>

          <s-stack direction="inline" justifyContent="end">
            <s-button type="submit" variant="primary" {...(saving ? { loading: true } : {})}>
              Save settings
            </s-button>
          </s-stack>
        </s-stack>
      </Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
