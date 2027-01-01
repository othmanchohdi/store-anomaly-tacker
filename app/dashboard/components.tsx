import type { ReactNode } from "react";
import { Form, Link, NavLink } from "react-router";
import { formatChange, formatCount, formatRate, timeAgo } from "../components/ui";
import type { AnomalyDTO, MetricTile } from "../lib/client-views";
import { DEFAULT_BOX, barGeometry, labelIndexes, lineGeometry, shortDate } from "./chart";

export type Tone = "critical" | "warning" | "ok" | "info" | "neutral";

/** App icon from the design system: teal tile, white trend line, coral marker. */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <svg viewBox="0 0 1024 1024" width={size} height={size} aria-hidden="true">
      <rect width="1024" height="1024" rx="224" fill="#0E7C7B" />
      <path
        d="M180 640 L360 560 L480 610 L610 380 L740 520 L860 430"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="64"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="610" cy="380" r="84" fill="#E4572E" stroke="#FFFFFF" strokeWidth="28" />
    </svg>
  );
}

export function Shell({ shopName, children }: { shopName: string; children: ReactNode }) {
  return (
    <div className="sat">
      <a className="sat-skip" href="#main">
        Skip to content
      </a>
      <header className="sat-top">
        <div className="sat-top-inner">
          <Link to="/dashboard" className="sat-brand">
            <LogoMark />
            <span>
              Store Anomaly Tracker
              <small>{shopName}</small>
            </span>
          </Link>
          <nav className="sat-nav" aria-label="Dashboard">
            <NavLink to="/dashboard" end>
              Overview
            </NavLink>
            <NavLink to="/dashboard/anomalies">Anomalies</NavLink>
            <NavLink to="/dashboard/metrics">Daily numbers</NavLink>
          </nav>
          <Form method="post" action="/dashboard/logout" className="sat-signout">
            <button type="submit" className="sat-btn">
              Sign out
            </button>
          </Form>
        </div>
      </header>
      <main id="main" className="sat-main">
        {children}
      </main>
      <footer className="sat-foot">
        Read-only view. Anomaly Tracker never changes your store, ads or pixels. Manage access in the app in Shopify
        admin, under Dashboard and phone.
      </footer>
    </div>
  );
}

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="sat-badge" data-tone={tone}>
      {children}
    </span>
  );
}

export function anomalyTone(a: Pick<AnomalyDTO, "category" | "severity" | "status">): Tone {
  if (a.status === "resolved") return "ok";
  if (a.category === "tracking") return "info";
  return a.severity === "critical" ? "critical" : "warning";
}

export function tileTone(status: MetricTile["status"]): Tone {
  return status === "critical" ? "critical" : status === "warning" ? "warning" : status === "healthy" ? "ok" : "neutral";
}

const TILE_WORD: Record<MetricTile["status"], string> = {
  critical: "Critical",
  warning: "Warning",
  healthy: "Healthy",
  waiting: "Waiting",
};

export function Tile({ t }: { t: MetricTile }) {
  return (
    <div className="sat-card">
      <div className="sat-tile-label">{t.label}</div>
      <div className="sat-tile-value">{formatRate(t.observed)}</div>
      <Badge tone={tileTone(t.status)}>
        {TILE_WORD[t.status]}
        {t.change !== null ? `: ${formatChange(t.change)}` : ""}
      </Badge>
      <div className="sat-tile-note">{t.note}</div>
    </div>
  );
}

export function AnomalyItem({ a, nowIso }: { a: AnomalyDTO; nowIso: string }) {
  return (
    <li>
      <Link to={`/dashboard/anomalies/${a.id}`} className="sat-anomaly">
        <div className="sat-card">
          <div className="sat-anomaly-head">
            <span className="sat-anomaly-title">{a.title}</span>
            <Badge tone={anomalyTone(a)}>{a.status === "resolved" ? "Resolved" : a.label}</Badge>
          </div>
          <p>{a.likelyCause}</p>
          <p className="sat-muted">
            {a.status === "resolved" && a.resolvedAt
              ? `Resolved ${timeAgo(a.resolvedAt, nowIso)}`
              : `Detected ${timeAgo(a.detectedAt, nowIso)}`}
            {a.change !== null ? ` · ${formatChange(a.change)} vs. baseline` : ""}
          </p>
        </div>
      </Link>
    </li>
  );
}

interface ChartProps {
  title: string;
  dates: string[];
  values: (number | null)[];
  format: (v: number | null) => string;
  /** Last value is today so far: drawn lighter. */
  partialLast?: boolean;
}

function Axis({ dates }: { dates: string[] }) {
  const slot = DEFAULT_BOX.width / Math.max(1, dates.length);
  return (
    <>
      <line
        className="sat-grid"
        x1={0}
        x2={DEFAULT_BOX.width}
        y1={DEFAULT_BOX.height - DEFAULT_BOX.bottom}
        y2={DEFAULT_BOX.height - DEFAULT_BOX.bottom}
      />
      {labelIndexes(dates.length).map((i) => (
        <text key={i} className="sat-axis" x={i * slot + slot / 2} y={DEFAULT_BOX.height - 4} textAnchor="middle">
          {shortDate(dates[i])}
        </text>
      ))}
    </>
  );
}

function latest(values: (number | null)[]) {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return values[i];
  return null;
}

export function BarChart({ title, dates, values, format, partialLast }: ChartProps) {
  const bars = barGeometry(values);
  const hasData = bars.length > 0;
  return (
    <figure className="sat-card sat-chart" style={{ margin: 0 }}>
      <figcaption className="sat-chart-title">
        <span className="sat-h2" style={{ margin: 0 }}>
          {title}
        </span>
        <span className="sat-chart-value">{format(latest(values))}</span>
      </figcaption>
      {hasData ? (
        <svg viewBox={`0 0 ${DEFAULT_BOX.width} ${DEFAULT_BOX.height}`} role="img" aria-label={`${title}, daily`}>
          {bars.map((b) => (
            <rect
              key={b.index}
              className={partialLast && b.index === values.length - 1 ? "sat-bar-today" : "sat-bar"}
              x={b.x}
              y={b.y}
              width={b.width}
              height={Math.max(b.height, 1)}
              rx={2}
            >
              <title>{`${shortDate(dates[b.index])}: ${format(b.value)}`}</title>
            </rect>
          ))}
          <Axis dates={dates} />
        </svg>
      ) : (
        <p className="sat-muted">No data for these days yet.</p>
      )}
    </figure>
  );
}

export function LineChart({ title, dates, values, format }: ChartProps) {
  const { points, path } = lineGeometry(values);
  return (
    <figure className="sat-card sat-chart" style={{ margin: 0 }}>
      <figcaption className="sat-chart-title">
        <span className="sat-h2" style={{ margin: 0 }}>
          {title}
        </span>
        <span className="sat-chart-value">{format(latest(values))}</span>
      </figcaption>
      {points.length ? (
        <svg viewBox={`0 0 ${DEFAULT_BOX.width} ${DEFAULT_BOX.height}`} role="img" aria-label={`${title}, daily`}>
          <path className="sat-line" d={path} />
          {points.map((p) => (
            <circle key={p.index} className="sat-point" cx={p.x} cy={p.y} r={3}>
              <title>{`${shortDate(dates[p.index])}: ${format(p.value)}`}</title>
            </circle>
          ))}
          <Axis dates={dates} />
        </svg>
      ) : (
        <p className="sat-muted">No data for these days yet.</p>
      )}
    </figure>
  );
}

export const fmtCount = (v: number | null) => formatCount(v);
export const fmtRate = (v: number | null) => formatRate(v);
