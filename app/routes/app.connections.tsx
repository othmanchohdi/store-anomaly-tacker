import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { timeAgo } from "../components/ui";
import { AD_PLATFORMS } from "../lib/engine/types";
import { requireShop } from "../services/context.server";
import {
  ConnectionError,
  disconnect,
  isAdPlatform,
  listAccountsFor,
  selectAccount,
  startConnect,
  syncConnection,
} from "../services/connectors/connections.server";
import { PROVIDERS } from "../services/connectors/providers.server";

const REVOKE_URLS: Record<string, string> = {
  ga4: "https://myaccount.google.com/permissions",
  google_ads: "https://myaccount.google.com/permissions",
  meta: "https://www.facebook.com/settings?tab=business_tools",
  tiktok: "https://business.tiktok.com/",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const url = new URL(request.url);
  const select = url.searchParams.get("select");
  const connections = await prisma.connection.findMany({ where: { shopId: shop.id } });
  const nowIso = new Date().toISOString();

  let choose: { provider: string; label: string; accounts: { id: string; name: string }[]; error?: string } | null = null;
  const pending = connections.find((c) => c.status === "pending" && (!select || c.provider === select));
  if (pending) {
    try {
      const accounts = await listAccountsFor(pending);
      choose = { provider: pending.provider, label: PROVIDERS[pending.provider as keyof typeof PROVIDERS].label, accounts };
    } catch (err) {
      choose = {
        provider: pending.provider,
        label: PROVIDERS[pending.provider as keyof typeof PROVIDERS].label,
        accounts: [],
        error: String((err as Error).message ?? err),
      };
    }
  }

  return {
    nowIso,
    domain: shop.domain,
    shopifyLastSync: shop.lastOrdersSyncAt?.toISOString() ?? null,
    connectedNote: url.searchParams.get("connected"),
    choose,
    platforms: AD_PLATFORMS.map((id) => {
      const p = PROVIDERS[id];
      const c = connections.find((x) => x.provider === id);
      return {
        id,
        label: p.label,
        description: p.description,
        configured: p.isConfigured(),
        status: c?.status ?? "not_connected",
        accountName: c?.accountName ?? null,
        lastSync: c?.lastSyncAt?.toISOString() ?? null,
        lastError: c?.lastError ?? null,
        revokeUrl: REVOKE_URLS[id],
      };
    }),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await requireShop(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const provider = String(form.get("provider") ?? "");
  if (!isAdPlatform(provider)) return { error: "Unknown platform." };
  try {
    if (intent === "connect") return { redirectTo: await startConnect(shop, provider) };
    if (intent === "select") {
      await selectAccount(shop.id, provider, String(form.get("accountId") ?? ""));
      return { ok: `${PROVIDERS[provider].label} connected.` };
    }
    if (intent === "disconnect") {
      await disconnect(shop.id, provider);
      return { ok: `${PROVIDERS[provider].label} disconnected.` };
    }
    if (intent === "sync") {
      const conn = await prisma.connection.findUniqueOrThrow({
        where: { shopId_provider: { shopId: shop.id, provider } },
      });
      await syncConnection(conn.id);
      return { ok: `${PROVIDERS[provider].label} synced.` };
    }
  } catch (err) {
    return { error: err instanceof ConnectionError ? err.message : `Something went wrong: ${(err as Error).message}` };
  }
  return { error: "Unknown action." };
};

type ActionData = { redirectTo?: string; ok?: string; error?: string };

export default function Connections() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionData>();
  const selected = useActionData<ActionData>();
  const result = fetcher.data ?? selected;

  // Ad platforms refuse to show their approval screen inside Shopify admin,
  // so it opens in the top-level window and returns here afterwards.
  useEffect(() => {
    if (fetcher.data?.redirectTo) window.open(fetcher.data.redirectTo, "_top");
  }, [fetcher.data?.redirectTo]);

  const act = (intent: string, provider: string) => fetcher.submit({ intent, provider }, { method: "post" });

  return (
    <s-page heading="Connections">
      <s-stack direction="block" gap="base">
        <s-text color="subdued">{d.domain}</s-text>
        <s-paragraph>
          There is no separate Anomaly Tracker login. You use your Shopify admin account, and each ad platform asks you
          to approve read-only access on its own authorization screen (OAuth). Anomaly Tracker never sees or stores your
          passwords. Phase 1 never edits your ads, pixels or store data, and you can disconnect any account at any time.
        </s-paragraph>

        {d.connectedNote ? <s-banner tone="success">Connected. The first data sync has started.</s-banner> : null}
        {result?.ok ? <s-banner tone="success">{result.ok}</s-banner> : null}
        {result?.error ? <s-banner tone="critical">{result.error}</s-banner> : null}

        {d.choose ? (
          <s-section heading={`Choose the ${d.choose.label} account to watch`}>
            {d.choose.error ? (
              <s-banner tone="critical">{d.choose.error}</s-banner>
            ) : d.choose.accounts.length === 0 ? (
              <s-paragraph>This login has no accounts Anomaly Tracker can read. Try another login.</s-paragraph>
            ) : (
              <Form method="post">
                <input type="hidden" name="intent" value="select" />
                <input type="hidden" name="provider" value={d.choose.provider} />
                <s-stack direction="block" gap="base">
                  <s-select name="accountId" label="Account">
                    {d.choose.accounts.map((a) => (
                      <s-option key={a.id} value={a.id}>
                        {a.name}
                      </s-option>
                    ))}
                  </s-select>
                  <s-button type="submit" variant="primary">
                    Use this account
                  </s-button>
                </s-stack>
              </Form>
            )}
          </s-section>
        ) : null}

        <s-section heading="Shopify">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center">
            <s-stack direction="block" gap="small-100">
              <s-text type="strong">Shopify</s-text>
              <s-text color="subdued">Orders and funnel events</s-text>
              <s-text color="subdued">Phase 1 · Last sync {timeAgo(d.shopifyLastSync, d.nowIso)}</s-text>
            </s-stack>
            <s-badge tone="success">Connected</s-badge>
          </s-stack>
        </s-section>

        {d.platforms.map((p) => (
          <s-section key={p.id} heading={p.label}>
            <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
              <s-stack direction="block" gap="small-100">
                <s-text color="subdued">{p.description}</s-text>
                <s-text color="subdued">
                  {p.status === "connected"
                    ? `Phase 1 · ${p.accountName ?? ""} · Last sync ${timeAgo(p.lastSync, d.nowIso)}`
                    : p.status === "pending"
                      ? "Phase 1 · Choose an account above"
                      : !p.configured
                        ? "Phase 1 · Not available yet"
                        : "Phase 1 · Not connected"}
                </s-text>
                {p.lastError ? <s-text tone="critical">{p.lastError}</s-text> : null}
              </s-stack>
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-badge
                  tone={p.status === "connected" ? "success" : p.status === "error" ? "critical" : "neutral"}
                >
                  {p.status === "connected"
                    ? "Connected"
                    : p.status === "pending"
                      ? "Pending"
                      : p.status === "error"
                        ? "Needs reconnecting"
                        : "Not connected"}
                </s-badge>
                {p.status === "connected" || p.status === "error" || p.status === "pending" ? (
                  <>
                    <s-button onClick={() => act("connect", p.id)}>Reconnect</s-button>
                    {p.status === "connected" ? <s-button onClick={() => act("sync", p.id)}>Sync now</s-button> : null}
                    <s-button tone="critical" onClick={() => act("disconnect", p.id)}>
                      Disconnect
                    </s-button>
                  </>
                ) : (
                  <s-button variant="primary" disabled={!p.configured} onClick={() => act("connect", p.id)}>
                    {p.id === "meta" ? "Connect with Meta" : p.id === "tiktok" ? "Connect with TikTok" : "Connect with Google"}
                  </s-button>
                )}
              </s-stack>
            </s-stack>
            {p.status === "connected" ? (
              <s-paragraph color="subdued">
                Disconnecting removes the access and this platform's data from Anomaly Tracker. You can also remove the
                app's access on the platform itself: <s-link href={p.revokeUrl} target="_blank">manage access</s-link>.
              </s-paragraph>
            ) : null}
          </s-section>
        ))}

        <s-section heading="Google Search Console">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center">
            <s-text color="subdued">Organic clicks and impressions for SEO alerts · Phase 2</s-text>
            <s-badge tone="neutral">Planned</s-badge>
          </s-stack>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
