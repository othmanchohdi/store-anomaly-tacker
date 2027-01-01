/** Plain-language labels and tones for the Diagnoses screen. Pure. */
import { CHANGE_LABELS } from "./changes";
import { ROOT_CAUSE_LABELS, STEP_LABELS, type ChangeKind, type Confidence, type RootCause, type StepName } from "./types";

export function rootCauseLabel(c: string): string {
  return ROOT_CAUSE_LABELS[c as RootCause] ?? "Unknown";
}

export function rootCauseTone(c: string): "critical" | "info" | "warning" | "neutral" {
  if (c === "storefront_break") return "critical";
  if (c === "tracking_break") return "info";
  if (c === "traffic_change" || c === "seasonality") return "warning";
  return "neutral";
}

export function confidenceLabel(c: string): string {
  const map: Record<Confidence, string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };
  return map[c as Confidence] ?? "Low confidence";
}

export function stepLabel(s: string): string {
  return STEP_LABELS[s as StepName] ?? s;
}

export function changeLabel(k: string): string {
  return CHANGE_LABELS[k as ChangeKind] ?? "Store change";
}

export function aiStatusText(status: string, providerLabel: string): string | null {
  switch (status) {
    case "skipped_plan":
      return "AI explanations are part of the Growth and Agency plans.";
    case "skipped_limit":
      return "This week's AI explanations are used up. The diagnosis above is complete without them.";
    case "not_configured":
      return `${providerLabel} is not set up for this app yet, so there is no AI explanation.`;
    case "failed":
      return `${providerLabel} could not write an explanation this time. The diagnosis above is unaffected.`;
    default:
      return null;
  }
}
