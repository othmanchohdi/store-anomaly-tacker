import { describe, expect, it } from "vitest";
import {
  aiFacts,
  aiGate,
  buildClaudeRequest,
  buildOpenAiRequest,
  inputsHash,
  parseClaudeResponse,
  parseOpenAiResponse,
  stableJson,
  validateDraft,
  weekStart,
} from "../app/lib/diagnosis/ai";
import { diagnose } from "../app/lib/diagnosis/classify";
import type { DiagnosisInput } from "../app/lib/diagnosis/types";

const input: DiagnosisInput = {
  anomaly: {
    metricKey: "add_to_cart_rate",
    category: "tracking",
    severity: "critical",
    date: "2027-01-20",
    detectedAt: "2027-01-20T14:00:00.000Z",
    observed: 0.05,
    baseline: 0.1,
    change: -0.5,
    details: { ordersChange: 0 },
  },
  synthetic: null,
  changes: [{ kind: "theme_published", occurredAt: "2027-01-20T12:00:00.000Z", subject: "Dawn", actor: "Sam Staff", source: "webhook" }],
  consent: null,
  seasonality: null,
};
const result = diagnose(input);
const DRAFT = { summary: "Tracking broke.", steps: ["Check pixels."], caveats: [] };

describe("AI layer", () => {
  it("sends only structured facts: no actor names", () => {
    const facts = aiFacts(input, result);
    const text = JSON.stringify(facts);
    expect(text).not.toContain("Sam Staff");
    expect(facts.changes[0]).toEqual({ kind: "theme_published", at: "2027-01-20T12:00:00.000Z", subject: "Dawn", actorKnown: true });
    expect(facts.diagnosis.rootCause).toBe("Tracking break");
  });

  it("hashes inputs stably", () => {
    expect(stableJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
    const h1 = inputsHash(input, result, "claude", "m");
    expect(inputsHash(input, result, "claude", "m")).toBe(h1);
    expect(inputsHash(input, result, "chatgpt", "m")).not.toBe(h1);
  });

  it("builds provider requests with a JSON schema", () => {
    const c = buildClaudeRequest("k", "claude-test", { a: 1 });
    expect(c.headers["x-api-key"]).toBe("k");
    expect((c.body.output_config as any).format.type).toBe("json_schema");
    expect((c.body as any).thinking).toBeUndefined();
    const o = buildOpenAiRequest("k", "gpt-test", { a: 1 });
    expect(o.headers.authorization).toBe("Bearer k");
    expect((o.body.response_format as any).json_schema.strict).toBe(true);
  });

  it("parses Claude responses and their stop reasons", () => {
    const ok = parseClaudeResponse({
      stop_reason: "end_turn",
      content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(DRAFT) }],
      usage: { input_tokens: 100, output_tokens: 20 },
    });
    expect(ok.ok).toBe(true);
    expect(ok.usage).toEqual({ input: 100, output: 20 });
    expect(parseClaudeResponse({ stop_reason: "refusal", content: [] })).toMatchObject({ ok: false, retryable: false });
    expect(parseClaudeResponse({ stop_reason: "schema_enforcement_failed", content: [] })).toMatchObject({ ok: false, retryable: true });
    expect(parseClaudeResponse({ stop_reason: "end_turn", content: [{ type: "text", text: "{bad" }] })).toMatchObject({ ok: false });
  });

  it("parses OpenAI responses", () => {
    expect(parseOpenAiResponse({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(DRAFT) } }] }).ok).toBe(true);
    expect(parseOpenAiResponse({ choices: [{ message: { refusal: "no" } }] })).toMatchObject({ ok: false, retryable: false });
    expect(parseOpenAiResponse({ choices: [{ finish_reason: "length", message: { content: "{" } }] })).toMatchObject({ ok: false });
  });

  it("validates and trims drafts", () => {
    expect(validateDraft({ summary: " x ", steps: ["a", "", "b", "c", "d", "e", "f"], caveats: [] })).toEqual({
      summary: "x",
      steps: ["a", "b", "c", "d", "e"],
      caveats: [],
    });
    expect(validateDraft({ summary: "", steps: [], caveats: [] })).toBeNull();
    expect(validateDraft({ summary: "x", steps: [1], caveats: [] })).toBeNull();
  });

  it("gates AI by plan, configuration and weekly limit", () => {
    expect(aiGate({ planAllowsAi: false, plan: "FREE", usedThisWeek: 0, providerConfigured: true })).toEqual({ allowed: false, reason: "plan" });
    expect(aiGate({ planAllowsAi: true, plan: "GROWTH", usedThisWeek: 0, providerConfigured: false })).toEqual({
      allowed: false,
      reason: "not_configured",
    });
    expect(aiGate({ planAllowsAi: true, plan: "GROWTH", usedThisWeek: 50, providerConfigured: true })).toEqual({ allowed: false, reason: "limit" });
    expect(aiGate({ planAllowsAi: true, plan: "GROWTH", usedThisWeek: 3, providerConfigured: true })).toEqual({ allowed: true });
  });

  it("finds the Monday of the week", () => {
    expect(weekStart("2027-01-20")).toBe("2027-01-18");
    expect(weekStart("2027-01-18")).toBe("2027-01-18");
    expect(weekStart("2027-01-17")).toBe("2027-01-11");
  });
});
