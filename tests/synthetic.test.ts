import { describe, expect, it } from "vitest";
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
} from "../app/lib/diagnosis/synthetic";

const PRODUCT_HTML = `<html><body>
<form method="post" action="/cart/add" id="product-form"><input name="id" value="1"><button type="submit" name="add">Add to cart</button></form>
<div data-shopify="payment-button"><shopify-accelerated-checkout></shopify-accelerated-checkout></div>
<cart-drawer class="drawer"></cart-drawer>
</body></html>`;

describe("synthetic storefront checks", () => {
  it("passes a normal product page and spots tracking gaps", () => {
    expect(evaluateProductPage({ status: 200, body: PRODUCT_HTML }).status).toBe("pass");
    expect(productPageSignals(PRODUCT_HTML)).toEqual({ addToCartForm: true, acceleratedCheckout: true, cartDrawer: true, soldOut: false });
  });

  it("fails 404, 500, missing form and sold out", () => {
    expect(evaluateProductPage({ status: 404, body: "" }).detail).toContain("404");
    expect(evaluateProductPage({ status: 503, body: "" }).detail).toContain("error");
    expect(evaluateProductPage({ status: 200, body: "<html>no form</html>" }).status).toBe("fail");
    const soldOut = `<form action="/cart/add"><button name="add" disabled>Sold out</button></form>`;
    expect(evaluateProductPage({ status: 200, body: soldOut }).detail).toContain("sold out");
  });

  it("reads add-to-cart results", () => {
    expect(evaluateAddToCart({ status: 200, body: JSON.stringify({ items: [{ id: 1 }] }) }).status).toBe("pass");
    expect(evaluateAddToCart({ status: 200, body: JSON.stringify({ id: 1, quantity: 1 }) }).status).toBe("pass");
    const refused = evaluateAddToCart({ status: 422, body: JSON.stringify({ description: "All 1 Tee are in your cart." }) });
    expect(refused.status).toBe("fail");
    expect(refused.detail).toContain("All 1 Tee");
    expect(evaluateAddToCart({ status: 200, body: "{}" }).status).toBe("fail");
  });

  it("reads the cart", () => {
    expect(evaluateCart({ status: 200, body: JSON.stringify({ item_count: 1 }) }).status).toBe("pass");
    expect(evaluateCart({ status: 200, body: JSON.stringify({ item_count: 0 }) }).status).toBe("fail");
    expect(evaluateCart({ status: 200, body: "<html>" }).status).toBe("fail");
  });

  it("accepts a redirect into checkout only", () => {
    expect(evaluateCheckoutStart({ status: 302, location: "https://shop.example.com/checkouts/cn/abc" }).status).toBe("pass");
    expect(evaluateCheckoutStart({ status: 302, location: "/cart" }).detail).toContain("back to the cart");
    expect(evaluateCheckoutStart({ status: 302, location: "/password" }).status).toBe("fail");
    expect(evaluateCheckoutStart({ status: 500 }).status).toBe("fail");
  });

  it("detects password pages and bot blocks", () => {
    expect(isPasswordPage({ status: 200, url: "https://x.myshopify.com/password" })).toBe(true);
    expect(isPasswordPage({ status: 200, body: '<form method="post" action="/password">' })).toBe(true);
    expect(isPasswordPage({ status: 200, body: PRODUCT_HTML })).toBe(false);
    expect(isBlocked({ status: 429 })).toBe(true);
    expect(isBlocked({ status: 200, body: "captcha" })).toBe(false);
  });

  it("picks an available variant and product", () => {
    expect(pickVariant(JSON.stringify({ title: "Tee", variants: [{ id: 1, available: false }, { id: 2, available: true }] }))).toEqual({
      variantId: 2,
      title: "Tee",
    });
    expect(pickVariant(JSON.stringify({ variants: [{ id: 1, available: false }] }))).toBeNull();
    expect(pickVariant("nope")).toBeNull();
    expect(
      pickProductHandle(JSON.stringify({ products: [{ handle: "gone", variants: [{ available: false }] }, { handle: "tee", variants: [{ available: true }] }] })),
    ).toBe("tee");
  });

  it("summarises steps and skips those after a failure", () => {
    const s = summarizeSteps([
      { step: "product_page", status: "pass", detail: "" },
      { step: "add_to_cart", status: "fail", detail: "x" },
    ]);
    expect(s.status).toBe("fail");
    expect(s.failedStep).toBe("add_to_cart");
    expect(s.steps.map((x) => x.status)).toEqual(["pass", "fail", "skipped", "skipped"]);
    expect(summarizeSteps([{ step: "product_page", status: "pass", detail: "" }]).status).toBe("error");
  });

  it("keeps a cookie jar", () => {
    const jar = new Map<string, string>();
    mergeCookies(jar, ["cart=abc; path=/; HttpOnly", "_s=1; Max-Age=100", "old=; Max-Age=0"]);
    expect(cookieHeader(jar)).toBe("cart=abc; _s=1");
    mergeCookies(jar, ["cart=; Max-Age=0"]);
    expect(cookieHeader(jar)).toBe("_s=1");
  });

  it("normalises the storefront origin", () => {
    expect(storefrontOrigin("shop.example.com")).toBe("https://shop.example.com");
    expect(storefrontOrigin("https://x.myshopify.com/path")).toBe("https://x.myshopify.com");
  });
});

import { parsePixelPayload } from "../app/lib/pixel-payload";

describe("pixel consent event", () => {
  it("maps consent_m to the marketing-consent session metric", () => {
    const p = parsePixelPayload(
      JSON.stringify({ shop: "a.myshopify.com", key: "k".repeat(20), events: [{ type: "consent_m", ts: new Date().toISOString() }] }),
    );
    expect(p?.events[0].metric).toBe("sessions_marketing_allowed");
  });
});
