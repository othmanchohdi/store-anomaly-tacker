/**
 * Synthetic storefront step test: pure checks on HTTP responses.
 *
 * The runner (services/synthetic.server.ts) walks the storefront with plain
 * HTTP requests and its own cookie jar, the way a browser without JavaScript
 * would: product page, add to cart (/cart/add.js), cart (/cart.js) and
 * checkout start (the redirect from /checkout). It never enters contact or
 * payment details, so no order or abandoned checkout is created, and it
 * clears its own cart at the end. It runs no JavaScript, so it does not fire
 * the app pixel or any ad pixel.
 *
 * TODO(open decision): a real headless browser (clicks, JavaScript errors,
 * theme app blocks) needs a browser service; Vercel functions cannot run one
 * comfortably. This HTTP version catches hard breaks (404, 5xx, sold out,
 * cart API errors, checkout not reachable).
 */
import { STEP_ORDER, type StepName, type StepResult, type StorefrontGaps, type SyntheticStatus } from "./types";

export interface HttpSnapshot {
  status: number;
  /** Final URL after redirects, when followed. */
  url?: string;
  /** Location header, when redirects are not followed. */
  location?: string | null;
  body?: string;
  ms?: number;
}

const pass = (step: StepName, detail: string, r?: HttpSnapshot): StepResult => ({
  step,
  status: "pass",
  detail,
  httpStatus: r?.status,
  ms: r?.ms,
});
const fail = (step: StepName, detail: string, r?: HttpSnapshot): StepResult => ({
  step,
  status: "fail",
  detail,
  httpStatus: r?.status,
  ms: r?.ms,
});

export function isPasswordPage(r: HttpSnapshot): boolean {
  if (r.url && /\/password(\?|$)/.test(r.url)) return true;
  if (r.location && /\/password(\?|$)/.test(r.location)) return true;
  const body = r.body ?? "";
  return /<form[^>]+action="\/password"/i.test(body) || /template-password/i.test(body);
}

/** Bot protection and rate limits answer 403/429 or a challenge page. */
export function isBlocked(r: HttpSnapshot): boolean {
  if (r.status === 429 || r.status === 403) return true;
  return /cf-challenge|challenge-platform|captcha/i.test(r.body ?? "") && r.status >= 400;
}

/** Signals on the product page HTML. */
export function productPageSignals(html: string): StorefrontGaps & { addToCartForm: boolean; soldOut: boolean } {
  const addToCartForm = /<form[^>]+action="[^"]*\/cart\/add/i.test(html) || /name="add"/i.test(html);
  const acceleratedCheckout =
    /shopify-payment-button/i.test(html) ||
    /shopify-accelerated-checkout/i.test(html) ||
    /data-shopify="payment-button"/i.test(html);
  const cartDrawer = /<cart-drawer|id="CartDrawer"|class="[^"]*cart-drawer|data-cart-drawer|id="cart-drawer"/i.test(html);
  // Only trust an explicit sold-out button state, not the word anywhere on the page.
  const soldOut = /<button[^>]*name="add"[^>]*disabled/i.test(html) && /sold out/i.test(html);
  return { addToCartForm, acceleratedCheckout, cartDrawer, soldOut };
}

export function evaluateProductPage(r: HttpSnapshot): StepResult {
  const step: StepName = "product_page";
  if (r.status >= 500) return fail(step, `The product page returned an error (${r.status}).`, r);
  if (r.status === 404) return fail(step, "The product page returned 404 (not found).", r);
  if (r.status !== 200) return fail(step, `The product page returned ${r.status}.`, r);
  const s = productPageSignals(r.body ?? "");
  if (!s.addToCartForm) return fail(step, "The product page loaded, but no add-to-cart form was found.", r);
  if (s.soldOut) return fail(step, "The test product shows as sold out.", r);
  return pass(step, "The product page loaded with an add-to-cart form.", r);
}

/** Response of POST /cart/add.js */
export function evaluateAddToCart(r: HttpSnapshot): StepResult {
  const step: StepName = "add_to_cart";
  let json: any = null;
  try {
    json = r.body ? JSON.parse(r.body) : null;
  } catch {
    json = null;
  }
  if (r.status === 422) {
    const why = typeof json?.description === "string" ? json.description : "the item could not be added";
    return fail(step, `Add to cart was refused: ${why.slice(0, 160)}`, r);
  }
  if (r.status >= 400) return fail(step, `Add to cart returned ${r.status}.`, r);
  const items = Array.isArray(json?.items) ? json.items : json?.id ? [json] : [];
  if (items.length === 0) return fail(step, "Add to cart answered, but no item came back.", r);
  return pass(step, "The test item was added to the cart.", r);
}

/** Response of GET /cart.js */
export function evaluateCart(r: HttpSnapshot): StepResult {
  const step: StepName = "cart";
  if (r.status >= 400) return fail(step, `The cart returned ${r.status}.`, r);
  let json: any = null;
  try {
    json = r.body ? JSON.parse(r.body) : null;
  } catch {
    return fail(step, "The cart did not return valid data.", r);
  }
  const count = Number(json?.item_count ?? 0);
  if (!(count > 0)) return fail(step, "The cart is empty after adding the test item.", r);
  return pass(step, `The cart holds ${count} item${count === 1 ? "" : "s"}.`, r);
}

/** Response of GET /checkout without following redirects. */
export function evaluateCheckoutStart(r: HttpSnapshot): StepResult {
  const step: StepName = "checkout_start";
  const loc = r.location ?? r.url ?? "";
  if (r.status >= 300 && r.status < 400) {
    if (/\/checkouts?\//.test(loc) || /checkout\.shopify\.com|\/cart\/c\//.test(loc)) {
      return pass(step, "Checkout started (the store redirected to its checkout).", r);
    }
    if (/\/cart(\?|$)/.test(loc)) return fail(step, "Checkout sent the shopper back to the cart.", r);
    if (/\/password/.test(loc)) return fail(step, "Checkout redirected to the store password page.", r);
    return fail(step, "Checkout redirected somewhere unexpected.", r);
  }
  if (r.status === 200 && /\/checkouts?\//.test(loc)) return pass(step, "The checkout page loaded.", r);
  if (r.status >= 400) return fail(step, `Checkout returned ${r.status}.`, r);
  return fail(step, "Checkout did not start.", r);
}

/** Pick a variant from the public product JSON (/products/{handle}.js). */
export function pickVariant(productJson: string): { variantId: number; title: string } | null {
  let p: any;
  try {
    p = JSON.parse(productJson);
  } catch {
    return null;
  }
  const variants: any[] = Array.isArray(p?.variants) ? p.variants : [];
  const v = variants.find((x) => x?.available) ?? null;
  if (!v || typeof v.id !== "number") return null;
  return { variantId: v.id, title: String(p.title ?? "") };
}

/** Pick an available product handle from the public /products.json list. */
export function pickProductHandle(productsJson: string): string | null {
  let data: any;
  try {
    data = JSON.parse(productsJson);
  } catch {
    return null;
  }
  const products: any[] = Array.isArray(data?.products) ? data.products : [];
  const hit = products.find((p) => Array.isArray(p?.variants) && p.variants.some((v: any) => v?.available));
  return typeof hit?.handle === "string" ? hit.handle : null;
}

/** Fill missing steps after a failure as skipped, and summarise. */
export function summarizeSteps(steps: StepResult[]): { status: SyntheticStatus; failedStep: StepName | null; steps: StepResult[] } {
  const byStep = new Map(steps.map((s) => [s.step, s]));
  const out: StepResult[] = [];
  let failedStep: StepName | null = null;
  for (const name of STEP_ORDER) {
    const s = byStep.get(name);
    if (failedStep || !s) {
      out.push({ step: name, status: "skipped", detail: failedStep ? "Not run: an earlier step failed." : "Not run." });
      continue;
    }
    out.push(s);
    if (s.status === "fail") failedStep = name;
  }
  const allPass = out.every((s) => s.status === "pass");
  return { status: failedStep ? "fail" : allPass ? "pass" : "error", failedStep, steps: out };
}

/** Simple cookie jar for the runner (name=value only, no attributes). */
export function mergeCookies(jar: Map<string, string>, setCookieHeaders: string[]): void {
  for (const h of setCookieHeaders) {
    const first = h.split(";")[0] ?? "";
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) continue;
    if (value === "" || /max-age=0/i.test(h)) jar.delete(name);
    else jar.set(name, value);
  }
}

export function cookieHeader(jar: Map<string, string>): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

/** Normalise a storefront origin (primary domain or myshopify domain). */
export function storefrontOrigin(domain: string): string {
  const d = domain.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return `https://${d}`;
}
