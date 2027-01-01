import prisma from "../db.server";
import {
  DEFAULT_CLAUDE_MODEL,
  buildClaudeRequest,
  buildOpenAiRequest,
  parseClaudeResponse,
  parseOpenAiResponse,
  weekStart,
  type AiParseResult,
  type AiProvider,
} from "../lib/diagnosis/ai";

/**
 * Keys are held by the app (env vars). TODO(open decision): whether merchants
 * can bring their own keys. Claude: ANTHROPIC_API_KEY (+ optional
 * AI_CLAUDE_MODEL). ChatGPT: OPENAI_API_KEY and OPENAI_MODEL (no default:
 * choose the model in the OpenAI account).
 */
export function providerConfig(provider: AiProvider): { apiKey: string; model: string } | null {
  if (provider === "claude") {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    return apiKey ? { apiKey, model: process.env.AI_CLAUDE_MODEL || DEFAULT_CLAUDE_MODEL } : null;
  }
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL;
  return apiKey && model ? { apiKey, model } : null;
}

export async function callModel(provider: AiProvider, facts: unknown): Promise<AiParseResult & { model: string }> {
  const cfg = providerConfig(provider);
  if (!cfg) return { ok: false, error: "AI provider is not configured.", retryable: false, usage: { input: 0, output: 0 }, model: "" };
  const req = provider === "claude" ? buildClaudeRequest(cfg.apiKey, cfg.model, facts) : buildOpenAiRequest(cfg.apiKey, cfg.model, facts);
  const parse = provider === "claude" ? parseClaudeResponse : parseOpenAiResponse;

  let last: AiParseResult = { ok: false, error: "No attempt made.", retryable: true, usage: { input: 0, output: 0 } };
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(90_000),
    });
    if (res.status === 429 || res.status >= 500) {
      last = { ok: false, error: `The AI provider returned ${res.status}.`, retryable: true, usage: { input: 0, output: 0 } };
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      return { ok: false, error: `The AI provider returned ${res.status}: ${text}`, retryable: false, usage: { input: 0, output: 0 }, model: cfg.model };
    }
    last = parse(await res.json());
    if (last.ok || !last.retryable) break;
  }
  return { ...last, model: cfg.model };
}

export async function recordAiUsage(shopId: string, localDate: string, usage: { input: number; output: number }) {
  const ws = weekStart(localDate);
  await prisma.aiUsage.upsert({
    where: { shopId_weekStart: { shopId, weekStart: ws } },
    create: { shopId, weekStart: ws, calls: 1, inputTokens: usage.input, outputTokens: usage.output },
    update: { calls: { increment: 1 }, inputTokens: { increment: usage.input }, outputTokens: { increment: usage.output } },
  });
}

export async function aiCallsThisWeek(shopId: string, localDate: string): Promise<number> {
  const row = await prisma.aiUsage.findUnique({ where: { shopId_weekStart: { shopId, weekStart: weekStart(localDate) } } });
  return row?.calls ?? 0;
}
