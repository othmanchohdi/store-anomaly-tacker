import type { LoaderFunctionArgs } from "react-router";
import { Link, data, useLoaderData } from "react-router";
import { formatChange, formatRate } from "../components/ui";
import { Badge, anomalyTone } from "../dashboard/components";
import { requireDashboardClient } from "../services/client-auth.server";
import { getAnomaly } from "../services/client-data.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireDashboardClient(request);
  const result = params.id ? await getAnomaly(shop, params.id) : null;
  if (!result) throw data(null, { status: 404 });
  return result;
};

const RATE_KEYS = ["add_to_cart_rate", "reached_checkout_rate", "conversion_rate"];
const CHANNEL: Record<string, string> = { email: "Email", slack: "Slack", push: "Phone" };
const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";

export default function DashboardAnomaly() {
  const { anomaly: a, alerts } = useLoaderData<typeof loader>();
  // Funnel anomalies store rates (0..1); the others store counts or ratios.
  const isRate = RATE_KEYS.includes(a.metricKey);
  const show = (v: number | null) => (v === null ? "—" : isRate ? formatRate(v) : String(Math.round(v * 100) / 100));
  return (
    <>
      <p>
        <Link to="/dashboard/anomalies">← All anomalies</Link>
      </p>
      <h1 className="sat-h1">{a.title}</h1>
      <p className="sat-sub" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Badge tone={anomalyTone(a)}>{a.status === "resolved" ? "Resolved" : a.label}</Badge>
        <span>
          Detected {fmt(a.detectedAt)} · Day measured {a.date}
          {a.resolvedAt ? ` · Resolved ${fmt(a.resolvedAt)}` : ""}
        </span>
      </p>

      <div className="sat-card">
        <dl className="sat-kv" style={{ margin: 0 }}>
          <div>
            <dt>Observed</dt>
            <dd>{show(a.observed)}</dd>
          </div>
          <div>
            <dt>Baseline (same weekday, 28 days)</dt>
            <dd>{show(a.baseline)}</dd>
          </div>
          <div>
            <dt>Change</dt>
            <dd>{a.change === null ? "—" : formatChange(a.change)}</dd>
          </div>
        </dl>
      </div>

      <section className="sat-section">
        <h2 className="sat-h2">Likely cause</h2>
        <p>{a.likelyCause}</p>
        <h2 className="sat-h2" style={{ marginTop: 24 }}>
          Check first
        </h2>
        <p>{a.nextCheck}</p>
      </section>

      <section className="sat-section">
        <h2 className="sat-h2">Alerts sent</h2>
        {alerts.length === 0 ? (
          <p className="sat-muted">No alert was sent for this anomaly (cooldown, or no channel set up).</p>
        ) : (
          <table className="sat-table">
            <thead>
              <tr>
                <th>Channel</th>
                <th>Status</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((d, i) => (
                <tr key={i}>
                  <td>{CHANNEL[d.channel] ?? d.channel}</td>
                  <td>{d.status === "sent" ? "Sent" : d.status === "failed" ? "Failed" : "Skipped"}</td>
                  <td>{fmt(d.sentAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
