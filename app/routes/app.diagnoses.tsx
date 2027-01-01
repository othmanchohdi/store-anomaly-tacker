import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { EmptyBlock, GroupHeading, IconLine, ResponsiveGrid, timeAgo, type IconType, type Tone } from "../components/ui";
import { AI_PROVIDER_LABELS, type AiProvider } from "../lib/diagnosis/ai";
import type { EvidenceItem, StepResult } from "../lib/diagnosis/types";
import {
  aiStatusText,
  changeLabel,
  confidenceLabel,
  rootCauseLabel,
  rootCauseTone,
  stepLabel,
} from "../lib/diagnosis/view";
import { getPlan } from "../lib/plans";
import { requireShop } from "../services/context.server";
import { diagnoseAnomaly, diagnoseOpenAnomalies } from "../services/diagnoses.server";
import { runSyntheticTest } from "../services/synthetic.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireShop(request);
  const now = new Date();
  const plan = getPlan(shop.plan);
  const [open, lastRun, changes] = await Promise.all([
    prisma.anomaly.findMany({
      where: { shopId: shop.id, status: "open" },
      orderBy: { detectedAt: "desc" },
      include: { diagnosis: true },
      take: 20,
    }),
    prisma.syntheticRun.findFirst({ where: { shopId: shop.id, finishedAt: { not: null } }, orderBy: { startedAt: "desc" } }),
    prisma.changeEvent.findMany({
      where: { shopId: shop.id, occurredAt: { gte: new Date(now.getTime() - Math.min(plan.activityHistoryDays, 7) * 86400_000) } },
      orderBy: { occurredAt: "desc" },
      take: 30,
    }),
  ]);
  const provider = (shop.aiProvider === "chatgpt" ? "chatgpt" : "claude") as AiProvider;
  const nowIso = now.toISOString();
  return {
    nowIso,
    providerLabel: AI_PROVIDER_LABELS[provider],
    aiPlan: plan.aiDiagnoses,
    syntheticEnabled: shop.syntheticEnabled,
    items: open.map((a) => ({
      id: a.id,
      title: a.title,
      detected: timeAgo(a.detectedAt.toISOString(), nowIso),
      diagnosis: a.diagnosis
        ? {
            rootCause: a.diagnosis.rootCause,
            confidence: a.diagnosis.confidence,
            evidence: (a.diagnosis.evidence as unknown as EvidenceItem[]) ?? [],
            nextChecks: (a.diagnosis.nextChecks as unknown as string[]) ?? [],
            updated: timeAgo(a.diagnosis.updatedAt.toISOString(), nowIso),
            aiStatus: a.diagnosis.aiStatus,
            aiSummary: a.diagnosis.aiSummary,
            aiSteps: (a.diagnosis.aiSteps as unknown as string[] | null) ?? [],
            aiCaveats: (a.diagnosis.aiCaveats as unknown as string[] | null) ?? [],
            aiModel: a.diagnosis.aiModel,
            aiProvider: a.diagnosis.aiProvider,
          }
        : null,
    })),
    lastRun: lastRun
      ? {
          status: lastRun.status,
          when: timeAgo(lastRun.finishedAt!.toISOString(), nowIso),
          steps: (lastRun.steps as unknown as StepResult[]) ?? [],
          skipReason: lastRun.skipReason,
          product: lastRun.productHandle,
          gaps: lastRun.gaps as { acceleratedCheckout?: boolean; cartDrawer?: boolean } | null,
        }
      : null,
    changes: changes.map((c) => ({
      id: c.id,
      label: changeLabel(c.kind),
      subject: c.subject,
      actor: c.actor ?? "Not available from Shopify",
      when: timeAgo(c.occurredAt.toISOString(), nowIso),
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await requireShop(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  if (intent === "run-test") {
    const r = await runSyntheticTest(shop.id, "manual");
    await diagnoseOpenAnomalies(shop.id, { withAi: false });
    if (r.status === "skipped") return { ok: false, message: r.skipReason ?? "The storefront test could not run." };
    return {
      ok: r.status === "pass",
      message: r.status === "pass" ? "Storefront test passed every step." : `Storefront test failed at ${stepLabel(r.failedStep ?? "")}.`,
    };
  }
  if (intent === "rediagnose") {
    const id = String(form.get("anomalyId") ?? "");
    const a = await prisma.anomaly.findFirst({ where: { id, shopId: shop.id } });
    if (!a) return { ok: false, message: "That alert is no longer open." };
    await diagnoseAnomaly(a.id, { withAi: true });
    return { ok: true, message: "Diagnosis updated." };
  }
  return { ok: false, message: "Unknown action." };
};

function diagnosisIcon(rootCause: string): IconType {
  if (rootCause === "storefront_break") return "alert-octagon";
  if (rootCause === "tracking_break") return "data-presentation";
  if (rootCause === "traffic_change") return "gauge";
  if (rootCause === "seasonality") return "calendar";
  return "search";
}

function confidenceTone(c: string): Tone {
  return c === "high" ? "success" : c === "medium" ? "warning" : "neutral";
}

type Item = ReturnType<typeof useLoaderData<typeof loader>>["items"][number];

function DiagnosisCard({ a, busy, onRediagnose, providerLabel }: { a: Item; busy: boolean; onRediagnose: () => void; providerLabel: string }) {
  const dx = a.diagnosis;
  return (
    <s-section accessibilityLabel={a.title}>
      <s-stack direction="block" gap="base">
        <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
          <s-icon type={dx ? diagnosisIcon(dx.rootCause) : "clock"} tone={dx ? (rootCauseTone(dx.rootCause) as Tone) : "neutral"} />
          <s-stack direction="block" gap="small-400">
            <s-text type="strong">{a.title}</s-text>
            <s-text color="subdued">
              {dx ? `Likely cause: ${rootCauseLabel(dx.rootCause).toLowerCase()} · Detected ${a.detected}` : `Detected ${a.detected} · Diagnosis pending`}
            </s-text>
          </s-stack>
          {dx ? <s-badge tone={confidenceTone(dx.confidence)}>{confidenceLabel(dx.confidence)}</s-badge> : null}
        </s-grid>
        {dx ? (
          <>
            <s-divider />
            <ResponsiveGrid wide="1fr 1fr" breakpoint={600} gap="large">
              <s-stack direction="block" gap="small-200">
                <s-text type="strong">Evidence</s-text>
                {dx.evidence.length ? (
                  <s-unordered-list>
                    {dx.evidence.map((e) => (
                      <s-list-item key={e.code}>{e.text}</s-list-item>
                    ))}
                  </s-unordered-list>
                ) : (
                  <s-text color="subdued">No evidence yet. The next check adds more data.</s-text>
                )}
              </s-stack>
              <s-stack direction="block" gap="small-200">
                <s-text type="strong">Next checks, in order</s-text>
                <s-ordered-list>
                  {dx.nextChecks.map((c, i) => (
                    <s-list-item key={i}>{c}</s-list-item>
                  ))}
                </s-ordered-list>
              </s-stack>
            </ResponsiveGrid>
            {dx.aiStatus === "done" && dx.aiSummary ? (
              <s-box padding="base" background="subdued" borderRadius="base">
                <s-stack direction="block" gap="small-200">
                  <IconLine icon="magic">{`Explained by ${dx.aiProvider === "chatgpt" ? "ChatGPT" : "Claude"}`}</IconLine>
                  <s-paragraph>{dx.aiSummary}</s-paragraph>
                  {dx.aiSteps.length ? (
                    <s-ordered-list>
                      {dx.aiSteps.map((st, i) => (
                        <s-list-item key={i}>{st}</s-list-item>
                      ))}
                    </s-ordered-list>
                  ) : null}
                  {dx.aiCaveats.map((c, i) => (
                    <s-text key={i} color="subdued">
                      {c}
                    </s-text>
                  ))}
                  <s-text color="subdued" fontSize="small">
                    {`Model: ${dx.aiModel ?? ""}. The cause and confidence come from the app's checks, not the model.`}
                  </s-text>
                </s-stack>
              </s-box>
            ) : aiStatusText(dx.aiStatus, providerLabel) ? (
              <IconLine icon="info">{aiStatusText(dx.aiStatus, providerLabel)}</IconLine>
            ) : null}
          </>
        ) : null}
        <s-stack direction="inline" gap="small-200" justifyContent="end">
          <s-button href="/app/fixes" variant="tertiary">
            Suggested fixes
          </s-button>
          <s-button onClick={onRediagnose} {...(busy ? { disabled: true } : {})}>
            Diagnose again
          </s-button>
        </s-stack>
      </s-stack>
    </s-section>
  );
}

export default function Diagnoses() {
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const busy = fetcher.state !== "idle";
  const result = fetcher.data;
  const gaps = [
    d.lastRun?.gaps?.acceleratedCheckout ? "accelerated checkout buttons" : null,
    d.lastRun?.gaps?.cartDrawer ? "a slide-out cart" : null,
  ].filter(Boolean);

  return (
    <s-page heading="Diagnoses">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => fetcher.submit({ intent: "run-test" }, { method: "post" })}
        {...(busy ? { loading: true } : {})}
      >
        Run storefront test
      </s-button>
      <s-stack direction="block" gap="large">
        {result ? <s-banner tone={result.ok ? "success" : "warning"}>{result.message}</s-banner> : null}

        <s-stack direction="block" gap="base">
          <GroupHeading
            title="Open alerts"
            description="Each alert gets a likely cause, a confidence level, the evidence and what to check first. Diagnoses only report; any fix waits for your approval on the Fixes page."
          />
          {d.items.length === 0 ? (
            <s-section accessibilityLabel="No open alerts">
              <EmptyBlock icon="check-circle" tone="success" heading="Nothing to diagnose" action={<s-button href="/app/anomalies">View anomalies</s-button>}>
                There are no open alerts right now.
              </EmptyBlock>
            </s-section>
          ) : (
            d.items.map((a) => (
              <DiagnosisCard
                key={a.id}
                a={a}
                busy={busy}
                providerLabel={d.providerLabel}
                onRediagnose={() => fetcher.submit({ intent: "rediagnose", anomalyId: a.id }, { method: "post" })}
              />
            ))
          )}
        </s-stack>

        <s-section heading="Storefront test">
          {d.lastRun ? (
            <s-stack direction="block" gap="base">
              <IconLine icon="clock">
                {`Last run ${d.lastRun.when}${d.lastRun.product ? ` · Test product: ${d.lastRun.product}` : ""}${d.syntheticEnabled ? "" : " · Scheduled runs are off in Settings"}`}
              </IconLine>
              {d.lastRun.skipReason ? <s-banner tone="warning">{d.lastRun.skipReason}</s-banner> : null}
              <s-table>
                <s-table-header-row>
                  <s-table-header listSlot="primary">Step</s-table-header>
                  <s-table-header listSlot="inline">Result</s-table-header>
                  <s-table-header listSlot="secondary">Detail</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {d.lastRun.steps.map((st) => (
                    <s-table-row key={st.step}>
                      <s-table-cell>
                        <s-text type="strong">{stepLabel(st.step)}</s-text>
                      </s-table-cell>
                      <s-table-cell>
                        <s-badge tone={st.status === "pass" ? "success" : st.status === "fail" ? "critical" : "neutral"}>
                          {st.status === "pass" ? "Passed" : st.status === "fail" ? "Failed" : "Not run"}
                        </s-badge>
                      </s-table-cell>
                      <s-table-cell>
                        <s-text color="subdued">{st.detail}</s-text>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
              {gaps.length ? (
                <IconLine icon="info">
                  {`Known tracking gaps on this store: ${gaps.join(" and ")}. These can skip funnel events, so diagnoses check them before blaming the store.`}
                </IconLine>
              ) : null}
              <s-text color="subdued" fontSize="small">
                The test walks the store with plain web requests and stops when checkout opens. It enters no contact or payment
                details, so it creates no order, and it clears its own cart.
              </s-text>
            </s-stack>
          ) : (
            <EmptyBlock icon="store" heading="No storefront test yet">
              Press Run storefront test to check product page, add to cart, cart and checkout start.
            </EmptyBlock>
          )}
        </s-section>

        <s-section heading="Recent store changes">
          {d.changes.length === 0 ? (
            <EmptyBlock icon="refresh" heading="No changes recorded">
              Theme publishes and edits, and pixel changes, show here once the app has the theme permission.
            </EmptyBlock>
          ) : (
            <s-table>
              <s-table-header-row>
                <s-table-header listSlot="primary">Change</s-table-header>
                <s-table-header listSlot="secondary">Theme or app</s-table-header>
                <s-table-header>By</s-table-header>
                <s-table-header listSlot="inline">When</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {d.changes.map((c) => (
                  <s-table-row key={c.id}>
                    <s-table-cell>
                      <s-text type="strong">{c.label}</s-text>
                    </s-table-cell>
                    <s-table-cell>{c.subject ?? "—"}</s-table-cell>
                    <s-table-cell>
                      <s-text color="subdued">{c.actor}</s-text>
                    </s-table-cell>
                    <s-table-cell>{c.when}</s-table-cell>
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
