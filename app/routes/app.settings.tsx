import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { adminAppUrl, buildAlertEmail, isSlackWebhookUrl } from "../lib/alert-message";
import { decryptOrNull, encrypt } from "../lib/crypto.server";
import { DEFAULT_THRESHOLDS, resolveThresholds } from "../lib/engine/thresholds";
import { getPlan } from "../lib/plans";
import { requireShop } from "../services/context.server";
import { AnnotatedSection, DetailRows, ResponsiveGrid } from "../components/ui";
import { sendEmail, sendSlack } from "../services/alerts.server";
import { buildSlackMessage } from "../lib/alert-message";

const PCT_FIELDS = [
  { key: "addToCartDrop", label: "Add-to-cart drop" },
  { key: "reachedCheckoutDrop", label: "Reached-checkout drop" },
  { key: "conversionDrop", label: "Conversion drop" },
  { key: "pixelEventDrop", label: "Pixel or platform event drop" },
  { key: "seoClicksDrop", label: "Organic search clicks drop" },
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
    plan: {
      name: plan.name,
      isFree: plan.id === "FREE",
      adAccounts: plan.maxAdAccounts,
      frequency: plan.checkFrequency,
      ai: plan.aiDiagnoses,
    },
    pct: PCT_FIELDS.map((f) => ({ ...f, value: Math.round(t[f.key] * 100), def: Math.round(DEFAULT_THRESHOLDS[f.key] * 100) })),
    minSessions: t.minSessionsPerDay,
    syntheticEnabled: shop.syntheticEnabled,
    syntheticProductHandle: shop.syntheticProductHandle ?? "",
    storefrontPasswordSaved: !!shop.storefrontPasswordEnc,
    fixesAvailable: process.env.FIXES_ENABLED === "true",
    fixesEnabled: shop.fixesEnabled,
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

  // Phase 2: storefront test settings.
  const handle = String(form.get("syntheticProductHandle") ?? "").trim().toLowerCase();
  if (handle && !/^[a-z0-9][a-z0-9-]{0,254}$/.test(handle)) errors.push("The test product handle can only contain letters, numbers and hyphens.");
  const storefrontPassword = String(form.get("storefrontPassword") ?? "");
  if (storefrontPassword.length > 200) errors.push("The storefront password is too long.");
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
      syntheticEnabled: form.get("syntheticEnabled") === "on",
      syntheticProductHandle: handle || null,
      ...(storefrontPassword ? { storefrontPasswordEnc: encrypt(storefrontPassword) } : {}),
      ...(form.get("clearStorefrontPassword") === "on" ? { storefrontPasswordEnc: null } : {}),
      // Phase 3: only meaningful when the app-wide FIXES_ENABLED switch is on.
      fixesEnabled: process.env.FIXES_ENABLED === "true" && form.get("fixesEnabled") === "on",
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
  const adAccounts = Number.isFinite(d.plan.adAccounts) ? String(d.plan.adAccounts) : "Unlimited";

  return (
    <s-page heading="Settings">
      {/* data-save-bar lets Shopify admin show its Save / Discard bar when a field changes. */}
      <Form method="post" data-save-bar>
        <input type="hidden" name="intent" value="save" />
        <s-stack direction="block" gap="large">
          {result && "ok" in result ? (
            <s-banner tone="success" dismissible>
              {result.ok}
            </s-banner>
          ) : null}
          {result && "error" in result ? (
            <s-banner tone="critical" heading="Settings were not saved">
              {result.error}
            </s-banner>
          ) : null}

          <AnnotatedSection
            title="Alert channels"
            description="Where alerts go when a check finds an anomaly. Email is included on every plan; Slack on Growth and Agency."
          >
            <s-stack direction="block" gap="base">
              <s-stack direction="block" gap="small-200">
                <s-checkbox name="emailAlerts" label="Email alerts" {...(d.emailAlerts ? { defaultChecked: true } : {})} />
                <s-email-field
                  name="alertEmail"
                  label="Send alerts to"
                  placeholder={d.defaultEmail || "you@example.com"}
                  details={d.defaultEmail ? `Leave empty to use the store email (${d.defaultEmail}).` : undefined}
                  defaultValue={d.alertEmail}
                />
              </s-stack>
              <s-divider />
              <s-stack direction="block" gap="small-200">
                <s-checkbox
                  name="slackAlerts"
                  label="Slack alerts"
                  {...(d.slackAlerts ? { defaultChecked: true } : {})}
                  {...(!d.slackAllowed ? { disabled: true } : {})}
                  details={d.slackAllowed ? undefined : "Slack alerts are part of the Growth and Agency plans."}
                />
                {d.slackAllowed ? (
                  <>
                    <s-url-field
                      name="slackWebhookUrl"
                      label="Slack incoming webhook URL"
                      placeholder={
                        d.slackConfigured ? "Saved. Paste a new URL to replace it." : "https://hooks.slack.com/services/..."
                      }
                    />
                    {d.slackConfigured ? <s-checkbox name="clearSlack" label="Remove the saved Slack webhook" /> : null}
                  </>
                ) : (
                  <s-box>
                    <s-link href="/app/plans">Compare plans</s-link>
                  </s-box>
                )}
              </s-stack>
              <s-divider />
              <s-checkbox name="sms" label="SMS alerts" details="Coming in Phase 2." disabled />
              <s-divider />
              <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
                <s-stack direction="block" gap="small-400">
                  <s-text type="strong">Test your alerts</s-text>
                  <s-text color="subdued" fontSize="small">
                    Sends a sample alert with the saved settings. Save first if you changed them.
                  </s-text>
                </s-stack>
                <s-button
                  icon="notification"
                  onClick={() => tester.submit({ intent: "test-alert" }, { method: "post" })}
                  {...(tester.state !== "idle" ? { loading: true } : {})}
                >
                  Send test alert
                </s-button>
              </s-grid>
              {testResult && "ok" in testResult ? (
                <s-banner tone="success" dismissible>
                  {testResult.ok}
                </s-banner>
              ) : null}
              {testResult && "error" in testResult ? <s-banner tone="critical">{testResult.error}</s-banner> : null}
            </s-stack>
          </AnnotatedSection>

          <s-divider />

          <AnnotatedSection
            title="Alert thresholds"
            description="How big a drop triggers an alert, compared with the same weekday over the last 28 days. Lower numbers alert sooner but more often."
          >
            <ResponsiveGrid wide="1fr 1fr" breakpoint={420} gap="base">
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
            </ResponsiveGrid>
          </AnnotatedSection>

          <s-divider />

          <AnnotatedSection
            title="AI model"
            description={
              d.plan.ai
                ? "The model that explains diagnoses and drafts fix steps. The root cause and confidence always come from the app's checks, never from the model."
                : "AI explanations are part of the Growth and Agency plans. Diagnoses themselves work on every plan."
            }
          >
            <s-choice-list name="aiProvider" label="Model provider" values={[d.aiProvider]}>
              <s-choice value="claude">Claude</s-choice>
              <s-choice value="chatgpt">ChatGPT</s-choice>
            </s-choice-list>
          </AnnotatedSection>

          <s-divider />

          <AnnotatedSection
            title="Storefront test"
            description="Walks product page, add to cart, cart and checkout start. It stops when checkout opens, creates no order and clears its own cart."
          >
            <s-stack direction="block" gap="base">
              <s-checkbox name="syntheticEnabled" label="Run scheduled storefront tests" defaultChecked={d.syntheticEnabled} />
              <s-text-field
                name="syntheticProductHandle"
                label="Test product handle"
                placeholder="Leave empty to use the first available product"
                defaultValue={d.syntheticProductHandle}
                details="The last part of the product's web address, for example classic-tee."
              />
              <s-password-field
                name="storefrontPassword"
                label="Storefront password"
                placeholder={d.storefrontPasswordSaved ? "Saved. Type a new one to replace it." : "Only for password-protected stores"}
                details="Stored encrypted and used only by the storefront test."
              />
              {d.storefrontPasswordSaved ? <s-checkbox name="clearStorefrontPassword" label="Remove the saved storefront password" /> : null}
            </s-stack>
          </AnnotatedSection>

          <s-divider />

          <AnnotatedSection
            title="Approved fixes"
            description="Lets the app make a suggested change after you approve it. Every change keeps its previous state so you can roll it back. Checkout is never changed by the app."
          >
            {d.fixesAvailable ? (
              <s-checkbox
                name="fixesEnabled"
                label="Allow the app to make changes I approve"
                defaultChecked={d.fixesEnabled}
                details="Off by default. Each change still needs its own approval on the Fixes page."
              />
            ) : (
              <s-paragraph color="subdued">Making changes is turned off for this app. Suggestions still appear on the Fixes page.</s-paragraph>
            )}
          </AnnotatedSection>

          <s-divider />

          <AnnotatedSection
            title="Plan and billing"
            description="Billed through your Shopify invoice. Every paid plan starts with a 7-day trial, once per store."
          >
            <s-stack direction="block" gap="base">
              <DetailRows
                rows={[
                  { label: "Current plan", value: <s-badge tone={d.plan.isFree ? "neutral" : "success"}>{d.plan.name}</s-badge> },
                  { label: "Stores", value: "1" },
                  { label: "Ad accounts", value: adAccounts },
                  { label: "Checks", value: d.plan.frequency === "hourly" ? "Every hour" : "Once a day" },
                  { label: "AI explanations", value: d.plan.ai ? "Included" : "Not included" },
                ]}
              />
              <s-stack direction="inline" justifyContent="end">
                <s-button href="/app/plans" variant={d.plan.isFree ? "primary" : "secondary"}>
                  {d.plan.isFree ? "Start a free trial" : "Change plan"}
                </s-button>
              </s-stack>
            </s-stack>
          </AnnotatedSection>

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
