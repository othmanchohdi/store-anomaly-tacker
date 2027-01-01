import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { ResponsiveGrid, type IconType } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

const PARTS: { icon: IconType; title: string; body: string }[] = [
  {
    icon: "search",
    title: "Root-cause class",
    body: "Storefront break, tracking break, traffic or campaign change, seasonality or unknown.",
  },
  { icon: "gauge", title: "Confidence", body: "How sure the diagnosis is, so you know how much to trust it." },
  { icon: "data-presentation", title: "Evidence", body: "The numbers and changes behind the conclusion." },
  { icon: "list-bulleted", title: "Next checks", body: "A short list of what to check first, in order." },
];

// Phase 2 placeholder: root-cause classes, confidence and next checks.
export default function Diagnoses() {
  return (
    <s-page heading="Diagnoses">
      <s-stack direction="block" gap="large">
        <s-section accessibilityLabel="Diagnoses are coming">
          <s-box paddingBlock="large-100">
            <s-stack direction="block" gap="small-200" alignItems="center">
              <s-icon type="magic" tone="info" />
              <s-heading>Diagnoses arrive in Phase 2</s-heading>
              <s-paragraph color="subdued">
                Every alert will come with a likely cause and what to check first. Diagnoses only report. They never
                change your store.
              </s-paragraph>
              <s-box paddingBlockStart="small-200">
                <s-button href="/app/anomalies">View current anomalies</s-button>
              </s-box>
            </s-stack>
          </s-box>
        </s-section>

        <s-stack direction="block" gap="base">
          <s-heading fontSize="large">What each diagnosis will include</s-heading>
          <ResponsiveGrid wide="1fr 1fr 1fr 1fr" narrow="1fr 1fr" breakpoint={760}>
            {PARTS.map((p) => (
              <s-section key={p.title} accessibilityLabel={p.title}>
                <s-stack direction="block" gap="small-200">
                  <s-icon type={p.icon} color="subdued" />
                  <s-text type="strong">{p.title}</s-text>
                  <s-text color="subdued">{p.body}</s-text>
                </s-stack>
              </s-section>
            ))}
          </ResponsiveGrid>
        </s-stack>

        <s-section heading="Example">
          <s-stack direction="block" gap="base">
            <s-grid gridTemplateColumns="auto 1fr auto" gap="base" alignItems="center">
              <s-icon type="alert-octagon" tone="critical" />
              <s-stack direction="block" gap="small-400">
                <s-text type="strong">Add-to-cart rate dropped 27% on the product page</s-text>
                <s-text color="subdued">Likely cause: storefront break</s-text>
              </s-stack>
              <s-badge tone="success">High confidence</s-badge>
            </s-grid>
            <s-divider />
            <ResponsiveGrid wide="1fr 1fr" breakpoint={600} gap="large">
              <s-stack direction="block" gap="small-200">
                <s-text type="strong">Evidence</s-text>
                <s-unordered-list>
                  <s-list-item>Add to cart fails on 3 of 5 synthetic runs since 14:20.</s-list-item>
                  <s-list-item>A theme was published at 14:12.</s-list-item>
                  <s-list-item>Sessions and traffic sources are steady.</s-list-item>
                </s-unordered-list>
              </s-stack>
              <s-stack direction="block" gap="small-200">
                <s-text type="strong">Next checks</s-text>
                <s-ordered-list>
                  <s-list-item>Review the theme published at 14:12.</s-list-item>
                  <s-list-item>Test add to cart on a product page.</s-list-item>
                  <s-list-item>Check app embeds that changed today.</s-list-item>
                </s-ordered-list>
              </s-stack>
            </ResponsiveGrid>
            <s-text color="subdued" fontSize="small">
              Example only. This is not data from your store.
            </s-text>
          </s-stack>
        </s-section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
