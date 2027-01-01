/**
 * AI layer (Phase 2): Claude or ChatGPT explains a diagnosis and drafts steps.
 *
 * Separation of duties (roadmap): the deterministic engine has already chosen
 * the root cause and confidence. The model receives only structured metric
 * values, the engine's result, the failed step and change events. It never
 * receives customer data, and its answer cannot change the class.
 *
 * Pure request builders and response parsers; the network call is in
 * services/ai.server.ts. Calls use plain HTTPS because the official SDKs are
 * not installed yet (TODO: switch to @anthropic-ai/sdk and openai once the
 * packages are added).
 */
import { createHash } from "node:crypto";
import { ROOT_CAUSE_LABELS, type DiagnosisInput, type DiagnosisResult } from "./types";

export type AiProvider = "claude" | "chatgpt";
export const AI_PROVIDERS: AiProvider[] = ["claude", "chatgpt"];
export const AI_PROVIDER_LABELS: Record<AiProvider, string> = { claude: "Claude", chatgpt: "ChatGPT" };

/** Bump when the prompt or schema changes, so stored diagnoses can be reproduced. */
export const PROMPT_VERSION = "diagnosis-prompt-1";

/** Default Claude model. Override with AI_CLAUDE_MODEL. */
export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-6";

export interface AiDraft {
  summary: string;
  steps: string[];
  caveats: string[];
}

export const AI_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "Two to four plain sentences for the merchant." },
    steps: { type: "array", items: { type: "string" }, description: "Ordered steps the merchant can follow." },
    caveats: { type: "array", items: { type: "string" }, description: "What the data cannot tell." },
  },
  required: ["summary", "steps", "caveats"],
  additionalProperties: false,
} as const;

const SYSTEM_PROMPT = [
  "You explain store anomaly diagnoses to Shopify merchants in plain, calm English.",
  "A deterministic engine has already chosen the root-cause class and confidence from the data. Do not change or contradict them; explain them.",
  "Use only the facts in the input. Do not invent numbers, apps, themes or events.",
  "Write the summary in two to four short sentences. Then give at most five steps in order, each one an action the merchant can take in Shopify admin or their ad accounts.",
  "Never suggest editing checkout code or checkout settings as an automatic change; checkout changes are always made by the merchant.",
  "If the confidence is low or the class is unknown, say what would settle it.",
].join("\n");

/** The only facts the model sees. No customer data. */
export function aiFacts(input: DiagnosisInput, result: DiagnosisResult) {
  const a = input.anomaly;
  return {
    alert: {
      metric: a.metricKey,
      phase1Category: a.category,
      date: a.date,
      observed: a.observed,
      baseline: a.baseline,
      change: a.change,
      ordersChange: a.details?.ordersChange ?? null,
      sessionsChange: a.details?.sessionsChange ?? null,
    },
    diagnosis: {
      rootCause: ROOT_CAUSE_LABELS[result.rootCause],
      confidence: result.confidence,
      evidence: result.evidence.map((e) => ({ for: ROOT_CAUSE_LABELS[e.supports], weight: e.weight, fact: e.text })),
      nextChecks: result.nextChecks,
    },
    storefrontTest: input.synthetic
      ? {
          status: input.synthetic.status,
          failedStep: input.synthetic.failedStep,
          steps: input.synthetic.steps.map((s) => ({ step: s.step, status: s.status, detail: s.detail })),
          acceleratedCheckout: input.synthetic.gaps?.acceleratedCheckout ?? null,
          cartDrawer: input.synthetic.gaps?.cartDrawer ?? null,
        }
      : null,
    changes: input.changes.map((c) => ({ kind: c.kind, at: c.occurredAt, subject: c.subject ?? null, actorKnown: !!c.actor })),
    consent: input.consent,
    seasonality: input.seasonality,
  };
}

/** Stable hash of the inputs, used to cache: the same inputs never call the model twice. */
export function inputsHash(input: DiagnosisInput, result: DiagnosisResult, provider: string, model: string): string {
  const facts = aiFacts(input, result);
  return createHash("sha256").update(stableJson({ facts, provider, model, v: PROMPT_VERSION })).digest("hex").slice(0, 32);
}

export function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(",")}}`;
}

export interface ProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export function buildClaudeRequest(apiKey: string, model: string, facts: unknown): ProviderRequest {
  return {
    url: "https://api.anthropic.com/v1/messages",
    headers: { "x-api-key": apiKey, "anthropic-version": "2026-10-21", "content-type": "application/json" },
    body: {
      model,
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      // Thinking runs adaptively by default on current models; effort keeps cost in check.
      output_config: { effort: "medium", format: { type: "json_schema", schema: AI_OUTPUT_SCHEMA } },
      messages: [{ role: "user", content: `Diagnosis input (JSON):\n${JSON.stringify(facts)}` }],
    },
  };
}

export function buildOpenAiRequest(apiKey: string, model: string, facts: unknown): ProviderRequest {
  return {
    url: "https://api.openai.com/v1/chat/completions",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: {
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Diagnosis input (JSON):\n${JSON.stringify(facts)}` },
      ],
      response_format: { type: "json_schema", json_schema: { name: "diagnosis_explanation", strict: true, schema: AI_OUTPUT_SCHEMA } },
    },
  };
}

export type AiParseResult =
  | { ok: true; draft: AiDraft; usage: { input: number; output: number } }
  | { ok: false; error: string; retryable: boolean; usage: { input: number; output: number } };

export function validateDraft(raw: unknown): AiDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);
  const steps = strings(r.steps);
  const caveats = strings(r.caveats);
  if (typeof r.summary !== "string" || !r.summary.trim() || !steps || !caveats) return null;
  return {
    summary: r.summary.trim().slice(0, 1500),
    steps: steps.map((s) => s.trim()).filter(Boolean).slice(0, 5).map((s) => s.slice(0, 400)),
    caveats: caveats.map((s) => s.trim()).filter(Boolean).slice(0, 3).map((s) => s.slice(0, 300)),
  };
}

export function parseClaudeResponse(json: any): AiParseResult {
  const usage = { input: Number(json?.usage?.input_tokens ?? 0), output: Number(json?.usage?.output_tokens ?? 0) };
  const stop = json?.stop_reason;
  if (stop === "refusal") return { ok: false, error: "The model declined this request.", retryable: false, usage };
  if (stop === "schema_enforcement_failed") return { ok: false, error: "The model's answer did not match the format.", retryable: true, usage };
  if (stop === "max_tokens") return { ok: false, error: "The model's answer was cut short.", retryable: true, usage };
  const texts = (Array.isArray(json?.content) ? json.content : []).filter((b: any) => b?.type === "text");
  const last = texts[texts.length - 1]?.text;
  if (typeof last !== "string") return { ok: false, error: "The model returned no text.", retryable: true, usage };
  try {
    const draft = validateDraft(JSON.parse(last));
    return draft ? { ok: true, draft, usage } : { ok: false, error: "The model's answer was incomplete.", retryable: true, usage };
  } catch {
    return { ok: false, error: "The model's answer was not valid JSON.", retryable: true, usage };
  }
}

export function parseOpenAiResponse(json: any): AiParseResult {
  const usage = { input: Number(json?.usage?.prompt_tokens ?? 0), output: Number(json?.usage?.completion_tokens ?? 0) };
  const choice = json?.choices?.[0];
  if (choice?.message?.refusal) return { ok: false, error: "The model declined this request.", retryable: false, usage };
  if (choice?.finish_reason === "length") return { ok: false, error: "The model's answer was cut short.", retryable: true, usage };
  const text = choice?.message?.content;
  if (typeof text !== "string") return { ok: false, error: "The model returned no text.", retryable: true, usage };
  try {
    const draft = validateDraft(JSON.parse(text));
    return draft ? { ok: true, draft, usage } : { ok: false, error: "The model's answer was incomplete.", retryable: true, usage };
  } catch {
    return { ok: false, error: "The model's answer was not valid JSON.", retryable: true, usage };
  }
}

/** Weekly AI diagnosis limits per plan. TODO(open decision): final metering. */
export const AI_WEEKLY_LIMITS: Record<string, number> = { FREE: 0, STARTER: 0, GROWTH: 50, AGENCY: 200 };

export type AiGate = { allowed: true } | { allowed: false; reason: "plan" | "limit" | "not_configured" };

export function aiGate(opts: { planAllowsAi: boolean; plan: string; usedThisWeek: number; providerConfigured: boolean }): AiGate {
  if (!opts.planAllowsAi) return { allowed: false, reason: "plan" };
  if (!opts.providerConfigured) return { allowed: false, reason: "not_configured" };
  const limit = AI_WEEKLY_LIMITS[opts.plan] ?? 0;
  if (opts.usedThisWeek >= limit) return { allowed: false, reason: "limit" };
  return { allowed: true };
}

/** Monday of the ISO week for a YYYY-MM-DD date (usage period key). */
export function weekStart(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const dow = (t.getUTCDay() + 6) % 7; // Monday = 0
  t.setUTCDate(t.getUTCDate() - dow);
  return t.toISOString().slice(0, 10);
}
