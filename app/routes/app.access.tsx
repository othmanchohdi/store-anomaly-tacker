import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { timeAgo } from "../components/ui";
import { requireShop } from "../services/context.server";
import {
  issueAccessCode,
  listClientSessions,
  revokeAllClientSessions,
  revokeClientSession,
} from "../services/client-auth.server";

/**
 * Phase 4-5: "Dashboard and phone". The merchant is already signed in to
 * Shopify admin, so this page is where the online dashboard and the phone app
 * get their access: a one-time link or pairing code, never a password.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const sessions = await listClientSessions(shop.id);
  return {
    nowIso: new Date().toISOString(),
    sessions: sessions.map((s) => ({
      id: s.id,
      kind: s.kind,
      label: s.label || (s.kind === "web" ? "Web browser" : "Phone"),
      platform: s.platform,
      push: s.kind === "mobile" ? (s.pushToken && s.pushAlerts ? "On" : "Off") : null,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
    })),
  };
};

type ActionResult =
  | { kind: "web"; url: string; expiresAt: string }
  | { kind: "mobile"; code: string; expiresAt: string }
  | { kind: "message"; ok: boolean; message: string };

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { shop } = await requireShop(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  if (intent === "web-link") {
    const { code, expiresAt } = await issueAccessCode(shop.id, "web");
    const base = (process.env.SHOPIFY_APP_URL || new URL(request.url).origin).replace(/\/$/, "");
    return { kind: "web", url: `${base}/dashboard/auth?code=${encodeURIComponent(code)}`, expiresAt: expiresAt.toISOString() };
  }
  if (intent === "pair-code") {
    const { code, expiresAt } = await issueAccessCode(shop.id, "mobile");
    return { kind: "mobile", code, expiresAt: expiresAt.toISOString() };
  }
  if (intent === "revoke") {
    const ok = await revokeClientSession(shop.id, String(form.get("id") ?? ""));
    return { kind: "message", ok, message: ok ? "Access removed." : "That device was already removed." };
  }
  if (intent === "revoke-all") {
    await revokeAllClientSessions(shop.id);
    return { kind: "message", ok: true, message: "Every browser and phone was signed out." };
  }
  return { kind: "message", ok: false, message: "Unknown action." };
};

function minutesLeft(iso: string) {
  return Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
}

export default function AccessPage() {
  const d = useLoaderData<typeof loader>();
  const web = useFetcher<typeof action>();
  const pair = useFetcher<typeof action>();
  const manage = useFetcher<typeof action>();
  const webResult = web.data?.kind === "web" ? web.data : null;
  const pairResult = pair.data?.kind === "mobile" ? pair.data : null;
  const message = manage.data?.kind === "message" ? manage.data : null;

  return (
    <s-page heading="Dashboard and phone">
      <s-stack direction="block" gap="base">
        <s-paragraph color="subdued">
          Follow your store outside Shopify admin. There is no separate password: access comes from this page, where
          you are already signed in with Shopify. Both are read-only, like the rest of Anomaly Tracker.
        </s-paragraph>

        {message ? <s-banner tone={message.ok ? "success" : "warning"}>{message.message}</s-banner> : null}

        <s-grid gridTemplateColumns="repeat(2, 1fr)" gap="base">
          <s-section heading="Online dashboard">
            <s-stack direction="block" gap="base">
              <s-paragraph>
                Opens your store's health, anomalies and daily numbers in a normal browser tab. The browser stays signed
                in for 30 days of use.
              </s-paragraph>
              {webResult ? (
                <s-stack direction="block" gap="small-200">
                  <s-button variant="primary" href={webResult.url} target="_blank">
                    Open the dashboard
                  </s-button>
                  <s-text color="subdued">
                    This link works once, for about {minutesLeft(webResult.expiresAt)} min. Don't share it.
                  </s-text>
                </s-stack>
              ) : (
                <s-button
                  variant="primary"
                  onClick={() => web.submit({ intent: "web-link" }, { method: "post" })}
                  {...(web.state !== "idle" ? { loading: true } : {})}
                >
                  Get a dashboard link
                </s-button>
              )}
            </s-stack>
          </s-section>

          <s-section heading="Phone app">
            <s-stack direction="block" gap="base">
              <s-paragraph>
                Install the Anomaly Tracker phone app, choose "Pair with my store", then type the code below. The phone
                gets a notification for each new anomaly.
              </s-paragraph>
              {pairResult ? (
                <s-stack direction="block" gap="small-200">
                  <s-heading>{pairResult.code}</s-heading>
                  <s-text color="subdued">
                    Works once, for about {minutesLeft(pairResult.expiresAt)} min. Only type it into the Anomaly Tracker
                    app.
                  </s-text>
                  <s-button onClick={() => pair.submit({ intent: "pair-code" }, { method: "post" })}>New code</s-button>
                </s-stack>
              ) : (
                <s-button
                  onClick={() => pair.submit({ intent: "pair-code" }, { method: "post" })}
                  {...(pair.state !== "idle" ? { loading: true } : {})}
                >
                  Show a pairing code
                </s-button>
              )}
            </s-stack>
          </s-section>
        </s-grid>

        <s-section heading="Signed-in browsers and phones">
          {d.sessions.length === 0 ? (
            <s-paragraph color="subdued">Nothing is signed in yet.</s-paragraph>
          ) : (
            <s-stack direction="block" gap="base">
              <s-table>
                <s-table-header-row>
                  <s-table-header>Device</s-table-header>
                  <s-table-header>Type</s-table-header>
                  <s-table-header>Notifications</s-table-header>
                  <s-table-header>Last used</s-table-header>
                  <s-table-header>Action</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {d.sessions.map((s) => (
                    <s-table-row key={s.id}>
                      <s-table-cell>{s.label}</s-table-cell>
                      <s-table-cell>{s.kind === "web" ? "Dashboard" : "Phone app"}</s-table-cell>
                      <s-table-cell>{s.push ?? "—"}</s-table-cell>
                      <s-table-cell>{timeAgo(s.lastUsedAt, d.nowIso)}</s-table-cell>
                      <s-table-cell>
                        <s-button
                          tone="critical"
                          variant="tertiary"
                          onClick={() => manage.submit({ intent: "revoke", id: s.id }, { method: "post" })}
                        >
                          Remove
                        </s-button>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
              <s-button
                tone="critical"
                onClick={() => manage.submit({ intent: "revoke-all" }, { method: "post" })}
              >
                Sign out everywhere
              </s-button>
            </s-stack>
          )}
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
