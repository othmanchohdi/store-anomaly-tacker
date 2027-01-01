import type { HeadersFunction, LinksFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { Outlet, isRouteErrorResponse, useLoaderData, useRouteError } from "react-router";
import dashboardCss from "../dashboard/dashboard.css?url";
import { Shell } from "../dashboard/components";
import { requireDashboardClient } from "../services/client-auth.server";

/**
 * Phase 4 online dashboard: layout for /dashboard/*. Signed in with a cookie
 * that the embedded app hands out (see app.access.tsx), never a password.
 */
export const links: LinksFunction = () => [
  { rel: "stylesheet", href: dashboardCss },
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
  { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;600&display=swap" },
];

export const meta: MetaFunction = () => [
  { title: "Store Anomaly Tracker" },
  { name: "robots", content: "noindex, nofollow" },
];

const DASHBOARD_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "X-Robots-Tag": "noindex",
};

export const headers: HeadersFunction = () => DASHBOARD_HEADERS;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireDashboardClient(request);
  return { shopName: shop.name || shop.domain };
};

export default function DashboardLayout() {
  const { shopName } = useLoaderData<typeof loader>();
  return (
    <Shell shopName={shopName}>
      <Outlet />
    </Shell>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <div className="sat">
      <div className="sat-center">
        <h1 className="sat-h1">{notFound ? "Not found" : "Something went wrong"}</h1>
        <p className="sat-sub">
          {notFound ? "This page doesn't exist for your store." : "Please reload the page in a moment."}
        </p>
        <a className="sat-btn" href="/dashboard">
          Back to the overview
        </a>
      </div>
    </div>
  );
}
