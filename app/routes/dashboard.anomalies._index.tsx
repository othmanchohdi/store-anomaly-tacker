import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { parseStatusFilter, type StatusFilter } from "../lib/client-views";
import { AnomalyItem } from "../dashboard/components";
import { requireDashboardClient } from "../services/client-auth.server";
import { listAnomalies } from "../services/client-data.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireDashboardClient(request);
  const url = new URL(request.url);
  const status = parseStatusFilter(url.searchParams.get("status"));
  const page = await listAnomalies(shop, { status, limit: 20, cursor: url.searchParams.get("cursor") });
  return { status, page, nowIso: new Date().toISOString(), isFirstPage: !url.searchParams.get("cursor") };
};

const FILTERS: { key: StatusFilter; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "resolved", label: "Resolved" },
  { key: "all", label: "All" },
];

export default function DashboardAnomalies() {
  const { status, page, nowIso, isFirstPage } = useLoaderData<typeof loader>();
  return (
    <>
      <h1 className="sat-h1">Anomalies</h1>
      <p className="sat-sub">Each anomaly names one likely cause and one thing to check first.</p>
      <nav className="sat-filters" aria-label="Filter anomalies">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            to={`/dashboard/anomalies?status=${f.key}`}
            className="sat-chip"
            aria-current={f.key === status ? "page" : undefined}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {page.items.length === 0 ? (
        <p className="sat-muted">
          {status === "open" ? "No open anomalies. Checks are watching your store." : "Nothing to show here yet."}
        </p>
      ) : (
        <ul className="sat-list">
          {page.items.map((a) => (
            <AnomalyItem key={a.id} a={a} nowIso={nowIso} />
          ))}
        </ul>
      )}
      <p style={{ display: "flex", gap: 12, marginTop: 16 }}>
        {!isFirstPage ? (
          <Link className="sat-btn" to={`/dashboard/anomalies?status=${status}`}>
            Newest
          </Link>
        ) : null}
        {page.nextCursor ? (
          <Link
            className="sat-btn"
            to={`/dashboard/anomalies?status=${status}&cursor=${encodeURIComponent(page.nextCursor)}`}
          >
            Older
          </Link>
        ) : null}
      </p>
    </>
  );
}
