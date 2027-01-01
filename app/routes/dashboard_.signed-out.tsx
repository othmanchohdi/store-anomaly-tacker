import type { HeadersFunction, LinksFunction, LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import dashboardCss from "../dashboard/dashboard.css?url";
import { LogoMark } from "../dashboard/components";

export const links: LinksFunction = () => [{ rel: "stylesheet", href: dashboardCss }];
export const meta: MetaFunction = () => [
  { title: "Store Anomaly Tracker" },
  { name: "robots", content: "noindex, nofollow" },
];
export const headers: HeadersFunction = () => ({ "Cache-Control": "no-store", "X-Frame-Options": "DENY" });

export const loader = ({ request }: LoaderFunctionArgs) => {
  const raw = new URL(request.url).searchParams.get("reason");
  const reason: "signed-out" | "link" | null = raw === "signed-out" ? "signed-out" : raw === "link" ? "link" : null;
  return { reason };
};

const TITLES = {
  "signed-out": "You're signed out",
  link: "That link has expired",
  none: "Open the dashboard from Shopify",
};

export default function SignedOut() {
  const { reason } = useLoaderData<typeof loader>();
  return (
    <div className="sat">
      <main className="sat-center">
        <LogoMark size={56} />
        <h1 className="sat-h1" style={{ marginTop: 16 }}>
          {TITLES[reason ?? "none"]}
        </h1>
        <p className="sat-sub">
          {reason === "link"
            ? "Dashboard links work once, for two minutes."
            : "There is no separate password for Store Anomaly Tracker."}
        </p>
        <div className="sat-card">
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>Open Store Anomaly Tracker in your Shopify admin.</li>
            <li>Go to Dashboard and phone.</li>
            <li>Choose Get a dashboard link, then Open the dashboard.</li>
          </ol>
        </div>
      </main>
    </div>
  );
}
