import type { Evaluation } from "./engine/types";
import type { MetricCardProps } from "../components/ui";
import { formatRate } from "../components/ui";

const SKIP_NOTES: Record<string, string> = {
  no_data: "Waiting for data from the app pixel.",
  low_traffic: "Fewer than the minimum sessions so far today. Checks start above it.",
  baseline_building: "Building the 28-day baseline.",
  baseline_zero: "No baseline activity to compare with.",
  low_volume: "Too few events to judge.",
  covered_by_pixel_health: "Covered by the pixel and event health alert.",
  no_order_baseline: "Waiting for order history.",
};

export function skipNote(reason?: string) {
  return reason ? (SKIP_NOTES[reason] ?? "Waiting for data.") : "Waiting for data.";
}

export function cardFromEvaluation(label: string, ev: Evaluation | undefined): MetricCardProps {
  if (!ev || ev.status === "skipped") {
    return { label, value: formatRate(ev?.observed), status: "waiting", note: skipNote(ev?.skipReason) };
  }
  if (ev.status === "breach") {
    return {
      label,
      value: formatRate(ev.observed),
      status: ev.severity === "critical" ? "critical" : "warning",
      change: ev.change ?? null,
      note: `Baseline ${formatRate(ev.baseline)}`,
    };
  }
  return {
    label,
    value: formatRate(ev.observed),
    status: "healthy",
    change: ev.change ?? null,
    note: `Baseline ${formatRate(ev.baseline)}`,
  };
}

export function evaluationsOf(summary: unknown): Evaluation[] {
  const s = summary as { evaluations?: Evaluation[] } | null;
  return Array.isArray(s?.evaluations) ? s!.evaluations : [];
}
