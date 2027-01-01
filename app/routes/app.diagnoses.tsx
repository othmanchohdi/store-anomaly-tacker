import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

// Phase 2 placeholder: root-cause classes, confidence and next checks.
export default function Diagnoses() {
  return (
    <s-page heading="Diagnoses (Phase 2)">
      <s-section>
        <s-empty-state heading="Diagnoses arrive in Phase 2">
          <s-paragraph>
            Each alert will get a root-cause class (storefront break, tracking break, traffic or campaign change,
            seasonality or unknown), a confidence level, the evidence behind it, and a short list of next checks in
            order. Diagnoses only report. They never change your store.
          </s-paragraph>
        </s-empty-state>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
