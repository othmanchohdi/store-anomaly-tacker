/**
 * Small shared pieces for the embedded screens. Built on Polaris web
 * components (s-*), which Shopify loads in the admin, so the app matches
 * Shopify admin styling (README: backend uses Polaris, not the brand teal).
 */
import type { ReactNode } from "react";

export type Tone = "critical" | "warning" | "success" | "info" | "neutral";

export function formatRate(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

export function formatChange(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  const n = Math.round(v * 100);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
}

export function formatCount(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return new Intl.NumberFormat("en-US").format(v);
}

export function timeAgo(iso: string | null | undefined, nowIso: string): string {
  if (!iso) return "never";
  const mins = Math.round((new Date(nowIso).getTime() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export function anomalyTone(category: string, severity: string): Tone {
  if (category === "tracking") return "info";
  return severity === "critical" ? "critical" : "warning";
}

export function anomalyLabel(category: string, severity: string): string {
  if (category === "tracking") return "Tracking";
  return severity === "critical" ? "Critical" : "Warning";
}

export function StatusBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <s-badge tone={tone}>{children}</s-badge>;
}

export interface MetricCardProps {
  label: string;
  value: string;
  status: "critical" | "warning" | "healthy" | "waiting";
  change?: number | null;
  note?: string;
}

export function MetricCard({ label, value, status, change, note }: MetricCardProps) {
  const tone: Tone =
    status === "critical" ? "critical" : status === "warning" ? "warning" : status === "healthy" ? "success" : "neutral";
  const word =
    status === "critical" ? "Critical" : status === "warning" ? "Warning" : status === "healthy" ? "Healthy" : "Waiting";
  return (
    <s-box padding="base" background="base" borderWidth="base" borderRadius="large" borderColor="base">
      <s-stack direction="block" gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value}</s-heading>
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-badge tone={tone}>
            {word}
            {change !== undefined && change !== null ? `: ${formatChange(change)}` : ""}
          </s-badge>
        </s-stack>
        {note ? <s-text color="subdued">{note}</s-text> : null}
      </s-stack>
    </s-box>
  );
}

export interface AnomalyView {
  id: string;
  title: string;
  severity: string;
  category: string;
  status: string;
  likelyCause: string;
  nextCheck: string;
  when: string;
}

export function AnomalyCard({ a }: { a: AnomalyView }) {
  const resolved = a.status === "resolved";
  return (
    <s-box padding="base" borderWidth="base" borderRadius="large" borderColor="base">
      <s-stack direction="block" gap="small-200">
        <s-stack direction="inline" gap="small-200" alignItems="center">
          <s-text type="strong">{a.title}</s-text>
          {resolved ? (
            <s-badge tone="success">Resolved</s-badge>
          ) : (
            <s-badge tone={anomalyTone(a.category, a.severity)}>{anomalyLabel(a.category, a.severity)}</s-badge>
          )}
        </s-stack>
        <s-paragraph>{a.likelyCause}</s-paragraph>
        <s-paragraph color="subdued">{a.nextCheck}</s-paragraph>
        <s-text color="subdued">{a.when}</s-text>
      </s-stack>
    </s-box>
  );
}

export function KeyValue({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <s-stack direction="block" gap="small-100">
      <s-text color="subdued">{label}</s-text>
      <s-text type="strong">{value}</s-text>
      {hint ? <s-text color="subdued">{hint}</s-text> : null}
    </s-stack>
  );
}
