/**
 * Phase 2 diagnosis types. The diagnosis engine is deterministic code: it
 * weighs evidence and picks one root-cause class with a confidence level.
 * The AI layer (ai.ts) only explains the result and drafts steps.
 */
import type { LocalDate } from "../time";

/** Root-cause classes from the roadmap. */
export type RootCause = "storefront_break" | "tracking_break" | "traffic_change" | "seasonality" | "unknown";
export const ROOT_CAUSES: RootCause[] = ["storefront_break", "tracking_break", "traffic_change", "seasonality", "unknown"];

export const ROOT_CAUSE_LABELS: Record<RootCause, string> = {
  storefront_break: "Storefront break",
  tracking_break: "Tracking break",
  traffic_change: "Traffic or campaign change",
  seasonality: "Seasonality",
  unknown: "Unknown",
};

export type Confidence = "high" | "medium" | "low";

/** Synthetic storefront step test. */
export type StepName = "product_page" | "add_to_cart" | "cart" | "checkout_start";
export const STEP_ORDER: StepName[] = ["product_page", "add_to_cart", "cart", "checkout_start"];
export const STEP_LABELS: Record<StepName, string> = {
  product_page: "Product page",
  add_to_cart: "Add to cart",
  cart: "Cart",
  checkout_start: "Checkout start",
};

export type StepStatus = "pass" | "fail" | "skipped";

export interface StepResult {
  step: StepName;
  status: StepStatus;
  /** Short reason in plain words, e.g. "The page returned 404". */
  detail: string;
  httpStatus?: number;
  ms?: number;
}

/** Tracking gaps seen on the storefront (roadmap: known tracking gaps). */
export interface StorefrontGaps {
  acceleratedCheckout: boolean;
  cartDrawer: boolean;
}

export type SyntheticStatus = "pass" | "fail" | "error" | "skipped";

export interface SyntheticSummary {
  status: SyntheticStatus;
  failedStep: StepName | null;
  steps: StepResult[];
  gaps: StorefrontGaps | null;
  /** When the run finished (ISO). */
  at: string;
  /** Why the run did not test the store (password page, bot protection...). */
  skipReason?: string;
}

/** A change in the store, from webhooks, polling or the app itself. */
export type ChangeKind =
  | "theme_published"
  | "theme_updated"
  | "app_installed"
  | "app_uninstalled"
  | "app_updated"
  | "pixel_connected"
  | "pixel_disconnected"
  | "other";

export interface ChangeEventView {
  kind: ChangeKind;
  occurredAt: string; // ISO
  subject?: string | null; // theme or app name
  actor?: string | null; // null = not available from Shopify
  source: "webhook" | "poll" | "events_api" | "app";
}

/** Share of Shopify orders that the app pixel saw, and share of sessions with marketing consent. */
export interface ConsentSignal {
  trackedOrderShare: number | null;
  trackedOrderShareBaseline: number | null;
  /** Signed fractional change, e.g. -0.3 = 30% fewer orders tracked. */
  trackedOrderShareChange: number | null;
  marketingConsentShare: number | null;
  marketingConsentShareBaseline: number | null;
  marketingConsentShareChange: number | null;
}

export interface SeasonalitySignal {
  /** The date falls in a known retail period the 28-day baseline does not cover. */
  period: string | null;
  /** Coefficient of variation of the same-weekday baseline values for the metric. */
  baselineSpread: number | null;
}

/** What the engine needs about the anomaly itself (a subset of the Anomaly row). */
export interface AnomalyInput {
  metricKey: string;
  category: string; // Phase 1 category: storefront | tracking | traffic | unknown
  severity: string;
  date: LocalDate;
  detectedAt: string; // ISO
  observed: number | null;
  baseline: number | null;
  change: number | null;
  details: Record<string, unknown> | null;
}

export interface DiagnosisInput {
  anomaly: AnomalyInput;
  synthetic: SyntheticSummary | null;
  changes: ChangeEventView[];
  consent: ConsentSignal | null;
  seasonality: SeasonalitySignal | null;
}

export interface EvidenceItem {
  /** Stable code, used by tests and by Phase 3 fix proposals. */
  code: string;
  supports: RootCause;
  weight: number;
  text: string;
}

export interface DiagnosisResult {
  rootCause: RootCause;
  confidence: Confidence;
  /** Winning score and the runner-up's, for transparency. */
  score: number;
  runnerUp: { rootCause: RootCause; score: number } | null;
  scores: Record<RootCause, number>;
  /** Evidence for the chosen class first, strongest first. */
  evidence: EvidenceItem[];
  /** Ordered next checks, at most 5. */
  nextChecks: string[];
  engineVersion: string;
}
