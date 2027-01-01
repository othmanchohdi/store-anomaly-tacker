import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useState } from "react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { EmptyBlock, GroupHeading, IconLine, timeAgo, type Tone } from "../components/ui";
import { fixesEnabled, ROLLBACK_WINDOW_DAYS } from "../lib/fixes/policy";
import type { FixAction, FixStatus, FixType, RecoveryStatus } from "../lib/fixes/types";
import { buttonsFor, FIX_ACTIONS, RECOVERY_LABELS, RISK_LABELS, STATUS_LABELS, type ButtonSpec } from "../lib/fixes/view";
import { requireShop } from "../services/context.server";
import { proposeFixesForShop, runFixAction } from "../services/fixes.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const now = new Date();
  const nowIso = now.toISOString();
  const enabled = fixesEnabled(process.env, shop);
  const [fixes, logs] = await Promise.all([
    prisma.fix.findMany({ where: { shopId: shop.id }, orderBy: { createdAt: "desc" }, take: 100, include: { anomaly: { select: { title: true } } } }),
    prisma.fixLog.findMany({ where: { shopId: shop.id }, orderBy: { at: "desc" }, take: 50, include: { fix: { select: { title: true } } } }),
  ]);
  const view = (f: (typeof fixes)[number]) => {
    const spec = { type: f.type as FixType, status: f.status as FixStatus, target: f.target as Record<string, unknown>, proposed: f.proposed as Record<string, unknown> };
    return {
      id: f.id,
      title: f.title,
      description: f.description,
      status: f.status as FixStatus,
      risk: f.risk as keyof typeof RISK_LABELS,
      mode: f.mode,
      steps: (f.steps as string[]) ?? [],
      alert: f.anomaly?.title ?? null,
      previewUrl: f.previewUrl,
      error: f.error,
      recovery: (f.recoveryStatus as RecoveryStatus | null) ?? null,
      recoveryNote: f.recoveryNote,
      applied: f.appliedAt ? timeAgo(f.appliedAt.toISOString(), nowIso) : null,
      approvedBy: f.approvedBy,
      buttons: buttonsFor(spec, enabled),
    };
  };
  const active = fixes.filter((f) => f.status === "proposed" || f.status === "preview_ready" || f.status === "failed");
  const applied = fixes.filter((f) => f.status === "applied");
  return {
    enabled,
    envEnabled: process.env.FIXES_ENABLED === "true",
    active: active.map(view),
    applied: applied.map(view),
    history: logs.map((l) => ({ id: l.id, fix: l.fix.title, action: l.action, actor: l.actor, when: timeAgo(l.at.toISOString(), nowIso) })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const ctx = await requireShop(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  if (intent === "suggest") {
    const n = await proposeFixesForShop(ctx.shop.id, ctx.admin);
    return { ok: true, message: n ? `${n} new suggestion${n === 1 ? "" : "s"}.` : "No new suggestions." };
  }
  if (!FIX_ACTIONS.includes(intent as FixAction)) return { ok: false, message: "Unknown action." };
  // The staff member behind this request, from Shopify's session token (embedded admin).
  const staff = (ctx as unknown as { sessionToken?: { sub?: string } }).sessionToken?.sub;
  return runFixAction(String(form.get("fixId") ?? ""), ctx.shop.id, intent as FixAction, {
    admin: ctx.admin,
    actor: staff ? `Staff member ${staff}` : "Store staff",
    confirmed: form.get("confirm") === "yes",
    grantedScopes: ctx.session.scope,
  });
};

const ACTION_LABELS: Record<string, string> = {
  proposed: "Suggested",
  approved: "Approved",
  preview_created: "Preview created",
  applied: "Applied",
  rolled_back: "Rolled back",
  failed: "Failed",
  dismissed: "Dismissed",
  marked_done: "Marked as done",
  recovery_checked: "Recovery checked",
};

function statusTone(s: FixStatus): Tone {
  return s === "applied" ? "success" : s === "failed" ? "critical" : s === "preview_ready" ? "info" : "neutral";
}

function recoveryTone(r: RecoveryStatus | null): Tone {
  return r === "recovered" ? "success" : r === "not_recovered" ? "critical" : "neutral";
}

type FixView = ReturnType<typeof useLoaderData<typeof loader>>["active"][number];

function FixCard({ f }: { f: FixView }) {
  const fetcher = useFetcher<typeof action>();
  const [confirm, setConfirm] = useState(false);
  const busy = fetcher.state !== "idle";
  const res = fetcher.data as { ok: boolean; message: string; previewUrl?: string } | undefined;
  const needsConfirm = f.buttons.some((b) => b.needsConfirm);
  const submit = (b: ButtonSpec) =>
    fetcher.submit({ intent: b.action, fixId: f.id, confirm: confirm ? "yes" : "no" }, { method: "post" });

  return (
    <s-section accessibilityLabel={f.title}>
      <s-stack direction="block" gap="base">
        <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
          <s-stack direction="block" gap="small-400">
            <s-text type="strong">{f.title}</s-text>
            {f.alert ? <s-text color="subdued">{`For: ${f.alert}`}</s-text> : null}
          </s-stack>
          <s-stack direction="inline" gap="small-200">
            <s-badge>{RISK_LABELS[f.risk]}</s-badge>
            <s-badge tone={statusTone(f.status)}>{STATUS_LABELS[f.status]}</s-badge>
            {f.recovery ? <s-badge tone={recoveryTone(f.recovery)}>{RECOVERY_LABELS[f.recovery]}</s-badge> : null}
          </s-stack>
        </s-grid>
        <s-paragraph>{f.description}</s-paragraph>
        {f.steps.length ? (
          <s-ordered-list>
            {f.steps.map((st, i) => (
              <s-list-item key={i}>{st}</s-list-item>
            ))}
          </s-ordered-list>
        ) : null}
        {f.previewUrl ? (
          <IconLine icon="external">
            <s-link href={f.previewUrl} target="_blank">
              Open the preview
            </s-link>
          </IconLine>
        ) : null}
        {f.applied ? <IconLine icon="clock">{`Applied ${f.applied}${f.approvedBy ? ` · Approved by ${f.approvedBy}` : ""}`}</IconLine> : null}
        {f.recoveryNote && f.status === "applied" ? <s-text color="subdued">{f.recoveryNote}</s-text> : null}
        {f.error ? <s-banner tone="warning">{f.error}</s-banner> : null}
        {res ? <s-banner tone={res.ok ? "success" : "critical"}>{res.message}</s-banner> : null}
        {f.buttons.length ? (
          <s-stack direction="block" gap="small-200">
            {needsConfirm ? (
              <s-checkbox
                label={f.status === "applied" ? "I want to undo this change in my store" : "I've read this change and want the app to make it in my store"}
                checked={confirm}
                onChange={(e: Event) => setConfirm((e.currentTarget as HTMLInputElement).checked)}
              />
            ) : null}
            <s-stack direction="inline" gap="small-200" justifyContent="end">
              {f.buttons.map((b) => (
                <s-button
                  key={b.action}
                  variant={b.primary ? "primary" : "secondary"}
                  {...(b.tone ? { tone: b.tone } : {})}
                  onClick={() => submit(b)}
                  {...(busy || (b.needsConfirm && !confirm) ? { disabled: true } : {})}
                >
                  {b.label}
                </s-button>
              ))}
            </s-stack>
          </s-stack>
        ) : null}
      </s-stack>
    </s-section>
  );
}

export default function Fixes() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const res = fetcher.data as { ok: boolean; message: string } | undefined;

  return (
    <s-page heading="Fixes">
      <s-button slot="primary-action" onClick={() => fetcher.submit({ intent: "suggest" }, { method: "post" })} {...(fetcher.state !== "idle" ? { loading: true } : {})}>
        Check for suggestions
      </s-button>
      <s-stack direction="block" gap="large">
        {!d.enabled ? (
          <s-banner tone="info" heading="Approved fixes are off">
            {d.envEnabled
              ? "You can read every suggestion. To let the app make approved changes, turn on approved fixes in Settings."
              : "You can read every suggestion. Making changes is turned off for this app."}
          </s-banner>
        ) : null}
        {res ? <s-banner tone={res.ok ? "success" : "warning"}>{res.message}</s-banner> : null}

        <s-stack direction="block" gap="base">
          <GroupHeading
            title="Suggested fixes"
            description="Nothing changes without your approval. Every change keeps its previous state so it can be rolled back. Checkout is never changed by the app."
          />
          {d.active.length === 0 ? (
            <s-section accessibilityLabel="No suggestions">
              <EmptyBlock icon="check-circle" tone="success" heading="No suggestions right now">
                Suggestions appear here when a diagnosis points to something the app can fix or check.
              </EmptyBlock>
            </s-section>
          ) : (
            d.active.map((f) => <FixCard key={f.id} f={f} />)
          )}
        </s-stack>

        <s-stack direction="block" gap="base">
          <GroupHeading title="Applied fixes" description={`Roll back any applied fix for ${ROLLBACK_WINDOW_DAYS} days.`} />
          {d.applied.length === 0 ? (
            <s-section accessibilityLabel="No applied fixes">
              <EmptyBlock icon="list-bulleted" heading="No applied fixes" />
            </s-section>
          ) : (
            d.applied.map((f) => <FixCard key={f.id} f={f} />)
          )}
        </s-stack>

        <s-section heading="Fix history">
          {d.history.length === 0 ? (
            <s-paragraph color="subdued">No activity yet.</s-paragraph>
          ) : (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Fix</s-table-header>
                <s-table-header listSlot="inline">What happened</s-table-header>
                <s-table-header>By</s-table-header>
                <s-table-header listSlot="secondary">When</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {d.history.map((h) => (
                  <s-table-row key={h.id}>
                    <s-table-cell>{h.fix}</s-table-cell>
                    <s-table-cell>{ACTION_LABELS[h.action] ?? h.action}</s-table-cell>
                    <s-table-cell>
                      <s-text color="subdued">{h.actor}</s-text>
                    </s-table-cell>
                    <s-table-cell>{h.when}</s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
