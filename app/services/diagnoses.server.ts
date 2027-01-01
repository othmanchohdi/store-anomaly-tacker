import type { Anomaly, Prisma } from "@prisma/client";
import prisma from "../db.server";
import { sameWeekdayBaselineDates } from "../lib/engine/baseline";
import { createSeriesReader } from "../lib/engine/series";
import { aiFacts, aiGate, inputsHash, PROMPT_VERSION, type AiProvider } from "../lib/diagnosis/ai";
import { CHANGE_WINDOW_HOURS } from "../lib/diagnosis/changes";
import { diagnose } from "../lib/diagnosis/classify";
import { baselineValuesFor } from "../lib/diagnosis/inputs";
import { consentSignal, seasonalitySignal } from "../lib/diagnosis/signals";
import type { DiagnosisInput } from "../lib/diagnosis/types";
import { getPlan } from "../lib/plans";
import { toLocalParts } from "../lib/time";
import { aiCallsThisWeek, callModel, providerConfig, recordAiUsage } from "./ai.server";
import { loadBuckets } from "./buckets.server";
import { recentChanges } from "./changes.server";
import { coverageFor } from "./checks.server";
import { shopifyqlEnabled } from "./shopifyql.server";
import { toSummary } from "./synthetic.server";

/** Gather the engine's inputs for one anomaly. Reads only; changes nothing. */
export async function buildDiagnosisInput(anomaly: Anomaly): Promise<DiagnosisInput> {
  const shop = await prisma.shop.findUniqueOrThrow({ where: { id: anomaly.shopId }, include: { connections: true } });
  const detected = anomaly.detectedAt;

  // Storefront test: the finished run closest to the detection time (within a day).
  const runs = await prisma.syntheticRun.findMany({
    where: {
      shopId: shop.id,
      finishedAt: { not: null, gte: new Date(detected.getTime() - 24 * 3600_000) },
      status: { not: "skipped" },
    },
    orderBy: { finishedAt: "desc" },
    take: 10,
  });
  const closest = runs.sort(
    (a, b) => Math.abs(a.finishedAt!.getTime() - detected.getTime()) - Math.abs(b.finishedAt!.getTime() - detected.getTime()),
  )[0];

  const changes = await recentChanges(shop.id, new Date(detected.getTime() - (CHANGE_WINDOW_HOURS + 2) * 3600_000));

  const dates = [anomaly.date, ...sameWeekdayBaselineDates(anomaly.date)];
  const reader = createSeriesReader(await loadBuckets(shop.id, dates), coverageFor(shop));
  const funnelSource = shopifyqlEnabled() && shop.analyticsCoverageFrom ? "shopify_analytics" : "shopify_pixel";
  const details = (anomaly.details ?? null) as Record<string, unknown> | null;
  const throughHour = typeof details?.throughHour === "number" ? (details.throughHour as number) : 23;

  return {
    anomaly: {
      metricKey: anomaly.metricKey,
      category: anomaly.category,
      severity: anomaly.severity,
      date: anomaly.date,
      detectedAt: detected.toISOString(),
      observed: anomaly.observed,
      baseline: anomaly.baseline,
      change: anomaly.change,
      details,
    },
    synthetic: closest ? toSummary(closest) : null,
    changes,
    consent: consentSignal(reader, anomaly.date),
    seasonality: seasonalitySignal(anomaly.date, baselineValuesFor(reader, anomaly.metricKey, anomaly.date, throughHour, funnelSource)),
  };
}

export interface DiagnoseOptions {
  /** Ask the model for an explanation when the plan allows it (cached by input hash). */
  withAi: boolean;
  now?: Date;
}

export async function diagnoseAnomaly(anomalyId: string, opts: DiagnoseOptions) {
  const anomaly = await prisma.anomaly.findUniqueOrThrow({ where: { id: anomalyId }, include: { shop: true, diagnosis: true } });
  const input = await buildDiagnosisInput(anomaly);
  const result = diagnose(input);
  const base = {
    rootCause: result.rootCause,
    confidence: result.confidence,
    score: result.score,
    scores: result.scores as unknown as Prisma.InputJsonValue,
    evidence: result.evidence as unknown as Prisma.InputJsonValue,
    nextChecks: result.nextChecks as unknown as Prisma.InputJsonValue,
    inputs: JSON.parse(JSON.stringify(input)) as Prisma.InputJsonValue,
    engineVersion: result.engineVersion,
  };
  let diagnosis = await prisma.diagnosis.upsert({
    where: { anomalyId },
    create: { shopId: anomaly.shopId, anomalyId, ...base },
    update: base,
  });

  if (!opts.withAi) return diagnosis;

  const shop = anomaly.shop;
  const plan = getPlan(shop.plan);
  const provider = (shop.aiProvider === "chatgpt" ? "chatgpt" : "claude") as AiProvider;
  const cfg = providerConfig(provider);
  const localDate = toLocalParts(opts.now ?? new Date(), shop.timezone).date;
  const gate = aiGate({
    planAllowsAi: plan.aiDiagnoses,
    plan: plan.id,
    usedThisWeek: await aiCallsThisWeek(shop.id, localDate),
    providerConfigured: !!cfg,
  });
  const hash = cfg ? inputsHash(input, result, provider, cfg.model) : null;
  if (hash && diagnosis.aiInputsHash === hash && diagnosis.aiStatus === "done") return diagnosis; // cached
  if (!gate.allowed) {
    const aiStatus = gate.reason === "plan" ? "skipped_plan" : gate.reason === "limit" ? "skipped_limit" : "not_configured";
    if (diagnosis.aiStatus !== "done") diagnosis = await prisma.diagnosis.update({ where: { id: diagnosis.id }, data: { aiStatus } });
    return diagnosis;
  }

  const res = await callModel(provider, aiFacts(input, result));
  if (res.usage.input || res.usage.output) await recordAiUsage(shop.id, localDate, res.usage);
  diagnosis = await prisma.diagnosis.update({
    where: { id: diagnosis.id },
    data: res.ok
      ? {
          aiStatus: "done",
          aiProvider: provider,
          aiModel: res.model,
          aiPromptVersion: PROMPT_VERSION,
          aiInputsHash: hash,
          aiSummary: res.draft.summary,
          aiSteps: res.draft.steps as unknown as Prisma.InputJsonValue,
          aiCaveats: res.draft.caveats as unknown as Prisma.InputJsonValue,
          aiError: null,
          aiAt: new Date(),
        }
      : { aiStatus: "failed", aiProvider: provider, aiModel: res.model, aiPromptVersion: PROMPT_VERSION, aiError: res.error.slice(0, 500), aiAt: new Date() },
  });
  return diagnosis;
}

/** Diagnose every open anomaly of a store. AI calls are capped per run. */
export async function diagnoseOpenAnomalies(shopId: string, opts: { withAi: boolean; maxAiCalls?: number; now?: Date }) {
  const open = await prisma.anomaly.findMany({ where: { shopId, status: "open" }, orderBy: { detectedAt: "desc" }, take: 20 });
  let aiLeft = opts.maxAiCalls ?? 3;
  for (const a of open) {
    const withAi = opts.withAi && aiLeft > 0;
    const d = await diagnoseAnomaly(a.id, { withAi, now: opts.now }).catch((err) => {
      console.error("diagnosis failed", a.id, err);
      return null;
    });
    if (withAi && d?.aiAt && Date.now() - d.aiAt.getTime() < 60_000) aiLeft--;
  }
  return open.length;
}
