import type React from "react";
import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { ResponsiveGrid, timeAgo, type IconType } from "../components/ui";
import { CONNECTORS, type ConnectorId } from "../lib/engine/types";
import { requireShop } from "../services/context.server";
import {
  ConnectionError,
  disconnect,
  isConnector,
  listAccountsFor,
  selectAccount,
  startConnect,
  syncConnection,
} from "../services/connectors/connections.server";
import { missingEnv, PROVIDERS } from "../services/connectors/providers.server";

const REVOKE_URLS: Record<string, string> = {
  ga4: "https://myaccount.google.com/permissions",
  google_ads: "https://myaccount.google.com/permissions",
  meta: "https://www.facebook.com/settings?tab=business_tools",
  tiktok: "https://business.tiktok.com/",
  search_console: "https://myaccount.google.com/permissions",
};

/** Days before a token with no refresh (Meta) runs out when the page starts warning. */
const EXPIRY_WARNING_DAYS = 10;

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
      choose = { provider: pending.provider, label: PROVIDERS[pending.provider as ConnectorId].label, accounts };
    } catch (err) {
      choose = {
        provider: pending.provider,
        label: PROVIDERS[pending.provider as ConnectorId].label,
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
    platforms: CONNECTORS.map((id) => {
      const p = PROVIDERS[id];
      const c = connections.find((x) => x.provider === id);
      const missing = missingEnv(id);
      // Meta tokens can't be refreshed: warn before the ~60 days run out.
      const expiresInDays =
        c?.status === "connected" && c.tokenExpiresAt && !c.refreshTokenEnc
          ? Math.max(0, Math.floor((c.tokenExpiresAt.getTime() - Date.now()) / 86400_000))
          : null;
      return {
        id,
        label: p.label,
        description: p.description,
        connectLabel: p.connectLabel,
        configured: missing.length === 0,
        missing,
        expiringInDays: expiresInDays !== null && expiresInDays <= EXPIRY_WARNING_DAYS ? expiresInDays : null,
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
  if (!isConnector(provider)) return { error: "Unknown platform." };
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

const PLATFORM_ICONS: Record<string, IconType> = {
  ga4: "chart-line",
  google_ads: "target",
  meta: "data-presentation",
  tiktok: "play-circle",
  search_console: "search",
};

function IconTile({ icon }: { icon: IconType }) {
  return (
    <s-box background="subdued" borderRadius="base" padding="small-200">
      <s-icon type={icon} />
    </s-box>
  );
}

function SourceRow({
  icon,
  title,
  badge,
  description,
  status,
  error,
  actions,
}: {
  icon: IconType;
  title: string;
  badge: React.ReactNode;
  description: string;
  status?: React.ReactNode;
  error?: string | null;
  actions?: React.ReactNode;
}) {
  return (
    <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
      <IconTile icon={icon} />
      <s-stack direction="block" gap="small-400">
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-text type="strong">{title}</s-text>
          {badge}
        </s-stack>
        <s-text color="subdued">{description}</s-text>
        {status ? (
          <s-text color="subdued" fontSize="small">
            {status}
          </s-text>
        ) : null}
        {error ? (
          <s-text tone="critical" fontSize="small">
            {error}
          </s-text>
        ) : null}
      </s-stack>
      {actions ? (
        <s-stack direction="inline" gap="small-200" alignItems="center" justifyContent="end">
          {actions}
        </s-stack>
      ) : (
        <span />
      )}
    </s-grid>
  );
}

export default function Connections() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionData>();
  const selected = useActionData<ActionData>();
  const result = fetcher.data ?? selected;
  const busyWith = fetcher.state !== "idle" ? `${fetcher.formData?.get("intent")}:${fetcher.formData?.get("provider")}` : "";

  // Ad platforms refuse to show their approval screen inside Shopify admin,
  // so it opens in the top-level window and returns here afterwards.
  useEffect(() => {
    if (fetcher.data?.redirectTo) window.open(fetcher.data.redirectTo, "_top");
  }, [fetcher.data?.redirectTo]);

  const act = (intent: string, provider: string) => fetcher.submit({ intent, provider }, { method: "post" });
  const loadingFor = (intent: string, provider: string) =>
    busyWith === `${intent}:${provider}` ? { loading: true } : {};
  const connectedCount = d.platforms.filter((p) => p.status === "connected").length;

  return (
    <s-page heading="Connections">
      <s-stack direction="block" gap="large">
        <s-text color="subdued">
          {`${connectedCount} of ${d.platforms.length} platforms connected · ${d.domain}`}
        </s-text>

        {d.connectedNote ? (
          <s-banner tone="success" dismissible>
            Connected. The first data sync has started.
          </s-banner>
        ) : null}
        {result?.ok ? (
          <s-banner tone="success" dismissible>
            {result.ok}
          </s-banner>
        ) : null}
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
                  <s-stack direction="inline" justifyContent="end">
                    <s-button type="submit" variant="primary">
                      Use this account
                    </s-button>
                  </s-stack>
                </s-stack>
              </Form>
            )}
          </s-section>
        ) : null}

        <s-section heading="Data sources">
          <s-stack direction="block" gap="base">
            <SourceRow
              icon="store"
              title="Shopify"
              badge={<s-badge tone="success">Connected</s-badge>}
              description="Orders and funnel events"
              status={`Last sync ${timeAgo(d.shopifyLastSync, d.nowIso)}`}
            />

            {d.platforms.map((p) => {
              const linked = p.status === "connected" || p.status === "error" || p.status === "pending";
              const menuId = `menu-${p.id}`;
              const modalId = `disconnect-${p.id}`;
              const badge =
                p.status === "connected" ? (
                  <s-badge tone="success">Connected</s-badge>
                ) : p.status === "pending" ? (
                  <s-badge tone="caution">Pending</s-badge>
                ) : p.status === "error" ? (
                  <s-badge tone="critical">Needs reconnecting</s-badge>
                ) : !p.configured ? (
                  <s-badge tone="caution">Setup needed</s-badge>
                ) : null;
              const expiry =
                p.expiringInDays === null
                  ? ""
                  : p.expiringInDays === 0
                    ? " · Access ends today. Reconnect to renew it."
                    : ` · Access ends in ${p.expiringInDays} day${p.expiringInDays === 1 ? "" : "s"}. Reconnect to renew it.`;
              const status =
                p.status === "connected"
                  ? `${p.accountName ? `${p.accountName} · ` : ""}Last sync ${timeAgo(p.lastSync, d.nowIso)}${expiry}`
                  : p.status === "pending"
                    ? "Choose an account above to finish connecting."
                    : p.status === "error"
                      ? undefined
                      : !p.configured
                        ? `This connection isn't set up in the app yet. Missing setting${p.missing.length === 1 ? "" : "s"}: ${p.missing.join(", ")}.`
                        : "Read-only access. You can disconnect at any time.";
              return (
                <s-stack key={p.id} direction="block" gap="base">
                  <s-divider />
                  <SourceRow
                    icon={PLATFORM_ICONS[p.id] ?? "connect"}
                    title={p.label}
                    badge={badge}
                    description={p.description}
                    status={status}
                    error={p.lastError}
                    actions={
                      linked ? (
                        <>
                          {p.status === "connected" ? (
                            <s-button icon="refresh" onClick={() => act("sync", p.id)} {...loadingFor("sync", p.id)}>
                              Sync now
                            </s-button>
                          ) : (
                            <s-button
                              variant="primary"
                              onClick={() => act("connect", p.id)}
                              {...loadingFor("connect", p.id)}
                            >
                              Reconnect
                            </s-button>
                          )}
                          <s-button
                            icon="menu-horizontal"
                            accessibilityLabel={`More actions for ${p.label}`}
                            commandFor={menuId}
                          />
                          <s-menu id={menuId} accessibilityLabel={`${p.label} actions`}>
                            {p.status === "connected" ? (
                              <s-button icon="connect" onClick={() => act("connect", p.id)}>
                                Reconnect
                              </s-button>
                            ) : null}
                            {p.status === "connected" ? (
                              <s-button icon="external" href={p.revokeUrl} target="_blank">
                                Manage access on the platform
                              </s-button>
                            ) : null}
                            <s-button icon="delete" tone="critical" commandFor={modalId} command="--show">
                              Disconnect
                            </s-button>
                          </s-menu>
                          <s-modal id={modalId} heading={`Disconnect ${p.label}?`}>
                            <s-paragraph>
                              Anomaly Tracker stops reading this account and removes its data. Alerts that compare it
                              with Shopify stop too. You can connect it again at any time.
                            </s-paragraph>
                            <s-button
                              slot="primary-action"
                              variant="primary"
                              tone="critical"
                              commandFor={modalId}
                              command="--hide"
                              onClick={() => act("disconnect", p.id)}
                            >
                              Disconnect
                            </s-button>
                            <s-button slot="secondary-actions" commandFor={modalId} command="--hide">
                              Cancel
                            </s-button>
                          </s-modal>
                        </>
                      ) : (
                        <s-button
                          variant="primary"
                          {...(!p.configured ? { disabled: true } : {})}
                          onClick={() => act("connect", p.id)}
                          {...loadingFor("connect", p.id)}
                        >
                          {p.connectLabel}
                        </s-button>
                      )
                    }
                  />
                </s-stack>
              );
            })}
          </s-stack>
        </s-section>

        <s-section heading="How connections work">
          <ResponsiveGrid wide="1fr 1fr 1fr" breakpoint={720} gap="large">
            <s-stack direction="block" gap="small-200">
              <s-icon type="lock" color="subdued" />
              <s-text type="strong">No extra login</s-text>
              <s-text color="subdued">
                You use your Shopify admin account. Each platform asks you to approve access on its own screen (OAuth).
              </s-text>
            </s-stack>
            <s-stack direction="block" gap="small-200">
              <s-icon type="shield-check-mark" color="subdued" />
              <s-text type="strong">Read-only</s-text>
              <s-text color="subdued">
                Phase 1 never edits your ads, pixels or store data, and never sees or stores your passwords.
              </s-text>
            </s-stack>
            <s-stack direction="block" gap="small-200">
              <s-icon type="x-circle" color="subdued" />
              <s-text type="strong">Disconnect any time</s-text>
              <s-text color="subdued">
                Disconnecting removes the access and that platform's data from Anomaly Tracker.
              </s-text>
            </s-stack>
          </ResponsiveGrid>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
