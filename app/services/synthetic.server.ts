import type { Prisma, Shop } from "@prisma/client";
import prisma from "../db.server";
import { decryptOrNull } from "../lib/crypto.server";
import {
  cookieHeader,
  evaluateAddToCart,
  evaluateCart,
  evaluateCheckoutStart,
  evaluateProductPage,
  isBlocked,
  isPasswordPage,
  mergeCookies,
  pickProductHandle,
  pickVariant,
  productPageSignals,
  storefrontOrigin,
  summarizeSteps,
  type HttpSnapshot,
} from "../lib/diagnosis/synthetic";
import type { StepResult, StorefrontGaps, SyntheticSummary } from "../lib/diagnosis/types";
import { getPlan } from "../lib/plans";

const STEP_TIMEOUT_MS = 15_000;
const USER_AGENT = "StoreAnomalyTracker-StorefrontTest/1.0";

/** Hours between scheduled storefront tests: hourly-check plans every 6 h, Free daily. */
export function syntheticIntervalHours(plan: string): number {
  return getPlan(plan).checkFrequency === "hourly" ? 6 : 24;
}

export function isSyntheticDue(shop: Pick<Shop, "plan" | "syntheticEnabled" | "lastSyntheticAt">, now = new Date()): boolean {
  if (!shop.syntheticEnabled) return false;
  if (!shop.lastSyntheticAt) return true;
  return now.getTime() - shop.lastSyntheticAt.getTime() >= syntheticIntervalHours(shop.plan) * 3600_000;
}

class Browserless {
  jar = new Map<string, string>();
  constructor(readonly origin: string) {}

  async request(path: string, init: { method?: string; body?: string; json?: boolean; follow?: boolean; form?: boolean } = {}): Promise<HttpSnapshot> {
    const started = Date.now();
    const headers: Record<string, string> = { "user-agent": USER_AGENT, accept: init.json ? "application/json" : "text/html" };
    const cookies = cookieHeader(this.jar);
    if (cookies) headers.cookie = cookies;
    if (init.body) headers["content-type"] = init.form ? "application/x-www-form-urlencoded" : "application/json";
    const res = await fetch(new URL(path, this.origin), {
      method: init.method ?? "GET",
      headers,
      body: init.body,
      redirect: init.follow === false ? "manual" : "follow",
      signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
    });
    const setCookies = typeof (res.headers as any).getSetCookie === "function" ? (res.headers as any).getSetCookie() : [];
    mergeCookies(this.jar, setCookies);
    const body = init.follow === false ? "" : (await res.text()).slice(0, 600_000);
    return { status: res.status, url: res.url, location: res.headers.get("location"), body, ms: Date.now() - started };
  }
}

/**
 * Walk the buying path once and store the result. Never places an order:
 * it stops at the redirect into checkout and clears its own cart.
 */
export async function runSyntheticTest(shopId: string, trigger: "schedule" | "anomaly" | "manual"): Promise<SyntheticSummary> {
  const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
  const run = await prisma.syntheticRun.create({ data: { shopId, trigger, status: "error", steps: [] } });
  const origin = storefrontOrigin(shop.storefrontDomain || shop.domain);
  const b = new Browserless(origin);
  const steps: StepResult[] = [];
  let gaps: StorefrontGaps | null = null;
  let skipReason: string | undefined;
  let handle = shop.syntheticProductHandle?.trim() || null;

  try {
    // Password-protected stores (development stores): unlock with the stored password.
    const password = decryptOrNull(shop.storefrontPasswordEnc);
    if (password) {
      await b.request("/password", { method: "POST", body: new URLSearchParams({ form_type: "storefront_password", password }).toString(), form: true });
    }
    if (!handle) {
      const list = await b.request("/products.json?limit=10", { json: true });
      if (isPasswordPage(list)) skipReason = "The store is password protected. Add the storefront password in Settings.";
      else if (isBlocked(list)) skipReason = `The storefront refused automated requests (${list.status}).`;
      else handle = pickProductHandle(list.body ?? "");
      if (!handle && !skipReason) skipReason = "No available product was found to test with. Pick a test product in Settings.";
    }

    if (handle && !skipReason) {
      const page = await b.request(`/products/${encodeURIComponent(handle)}`);
      if (isPasswordPage(page)) skipReason = "The store is password protected. Add the storefront password in Settings.";
      else if (isBlocked(page)) skipReason = `The storefront refused automated requests (${page.status}).`;
      else {
        const productStep = evaluateProductPage(page);
        steps.push(productStep);
        const sig = productPageSignals(page.body ?? "");
        gaps = { acceleratedCheckout: sig.acceleratedCheckout, cartDrawer: sig.cartDrawer };

        if (productStep.status === "pass") {
          const pj = await b.request(`/products/${encodeURIComponent(handle)}.js`, { json: true });
          const variant = pj.status === 200 ? pickVariant(pj.body ?? "") : null;
          if (!variant) {
            steps.push({ step: "add_to_cart", status: "fail", detail: "No variant of the test product is available to buy.", httpStatus: pj.status });
          } else {
            const add = await b.request("/cart/add.js", {
              method: "POST",
              json: true,
              body: JSON.stringify({ items: [{ id: variant.variantId, quantity: 1 }] }),
            });
            const addStep = evaluateAddToCart(add);
            steps.push(addStep);
            if (addStep.status === "pass") {
              const cartStep = evaluateCart(await b.request("/cart.js", { json: true }));
              steps.push(cartStep);
              if (cartStep.status === "pass") steps.push(evaluateCheckoutStart(await b.request("/checkout", { follow: false })));
            }
          }
        }
        // Clean up our own cart (it only exists in this test's cookies).
        await b.request("/cart/clear.js", { method: "POST", json: true, body: "{}" }).catch(() => undefined);
      }
    }
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    if (steps.length === 0) skipReason = `The storefront could not be reached: ${msg.slice(0, 200)}`;
    else steps.push({ step: nextStep(steps), status: "fail", detail: `The request failed: ${msg.slice(0, 200)}` });
  }

  const summary = skipReason
    ? { status: "skipped" as const, failedStep: null, steps: summarizeSteps([]).steps.map((s) => ({ ...s, detail: "Not run." })) }
    : summarizeSteps(steps);
  const now = new Date();
  await prisma.$transaction([
    prisma.syntheticRun.update({
      where: { id: run.id },
      data: {
        status: summary.status,
        failedStep: summary.failedStep,
        steps: summary.steps as unknown as Prisma.InputJsonValue,
        gaps: (gaps ?? undefined) as Prisma.InputJsonValue | undefined,
        skipReason: skipReason ?? null,
        productHandle: handle,
        finishedAt: now,
      },
    }),
    prisma.shop.update({ where: { id: shopId }, data: { lastSyntheticAt: now } }),
  ]);
  return { ...summary, gaps, at: now.toISOString(), skipReason };
}

function nextStep(done: StepResult[]): StepResult["step"] {
  const order = ["product_page", "add_to_cart", "cart", "checkout_start"] as const;
  return order[Math.min(done.length, order.length - 1)];
}

/** The latest finished run as the engine's summary shape. */
export function toSummary(run: {
  status: string;
  failedStep: string | null;
  steps: unknown;
  gaps: unknown;
  skipReason: string | null;
  finishedAt: Date | null;
  startedAt: Date;
}): SyntheticSummary {
  return {
    status: run.status as SyntheticSummary["status"],
    failedStep: (run.failedStep as SyntheticSummary["failedStep"]) ?? null,
    steps: (Array.isArray(run.steps) ? run.steps : []) as StepResult[],
    gaps: (run.gaps as StorefrontGaps | null) ?? null,
    at: (run.finishedAt ?? run.startedAt).toISOString(),
    skipReason: run.skipReason ?? undefined,
  };
}
