import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();
  return (
    <AppProvider apiKey={apiKey}>
      <s-app-nav>
        {/* rel="home" marks the app's home page for App Bridge */}
        <s-link href="/app" {...{ rel: "home" }}>
          Overview
        </s-link>
        {/* The home link above is not shown in the menu, so Overview gets its own item. */}
        <s-link href="/app/overview">Overview</s-link>
        <s-link href="/app/anomalies">Anomalies</s-link>
        <s-link href="/app/store">Store</s-link>
        <s-link href="/app/pixels">Pixels and events</s-link>
        <s-link href="/app/diagnoses">Diagnoses</s-link>
        <s-link href="/app/fixes">Fixes</s-link>
        <s-link href="/app/connections">Connections</s-link>
        <s-link href="/app/settings">Settings</s-link>
        <s-link href="/app/access">Dashboard and phone</s-link>
        <s-link href="/app/plans">Plans</s-link>
      </s-app-nav>
      <Outlet />
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses so their headers are included.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
