/**
 * Plans and what each one unlocks. Prices are the README's PROPOSED prices,
 * not final (open decision). Change them here and in shopify.server.ts billing.
 */

export type PlanId = "FREE" | "STARTER" | "GROWTH" | "AGENCY";

export interface PlanEntitlements {
  id: PlanId;
  name: string;
  /** Monthly price in USD. TODO(open decision): final prices. */
  priceUsd: number;
  /** Outside accounts (GA4, Google Ads, Meta, TikTok, Search Console) that can be connected. */
  maxAdAccounts: number;
  checkFrequency: "daily" | "hourly";
  slackAlerts: boolean;
  aiDiagnoses: boolean; // Phase 2
  activityHistoryDays: number;
  teamSeats: boolean; // later phase
  trialDays: number;
}

export const PLANS: Record<PlanId, PlanEntitlements> = {
  FREE: {
    id: "FREE",
    name: "Free",
    priceUsd: 0,
    maxAdAccounts: 1,
    checkFrequency: "daily",
    slackAlerts: false,
    aiDiagnoses: false,
    activityHistoryDays: 3,
    teamSeats: false,
    trialDays: 0,
  },
  STARTER: {
    id: "STARTER",
    name: "Starter",
    priceUsd: 9,
    maxAdAccounts: 2,
    checkFrequency: "hourly",
    slackAlerts: false,
    aiDiagnoses: false,
    activityHistoryDays: 7,
    teamSeats: false,
    trialDays: 7,
  },
  GROWTH: {
    id: "GROWTH",
    name: "Growth",
    priceUsd: 29,
    maxAdAccounts: 6,
    checkFrequency: "hourly",
    slackAlerts: true,
    aiDiagnoses: true,
    activityHistoryDays: 30,
    teamSeats: false,
    trialDays: 7,
  },
  AGENCY: {
    id: "AGENCY",
    name: "Agency",
    priceUsd: 49,
    maxAdAccounts: Number.POSITIVE_INFINITY,
    checkFrequency: "hourly",
    slackAlerts: true,
    aiDiagnoses: true,
    activityHistoryDays: 30,
    teamSeats: true,
    trialDays: 7,
  },
};

/** Billing plan names used with Shopify Billing (must match shopify.server.ts). */
export const BILLING_PLAN_NAMES = {
  STARTER: "Starter",
  GROWTH: "Growth",
  AGENCY: "Agency",
} as const;

export function planFromBillingName(name: string | null | undefined): PlanId {
  switch (name) {
    case BILLING_PLAN_NAMES.STARTER:
      return "STARTER";
    case BILLING_PLAN_NAMES.GROWTH:
      return "GROWTH";
    case BILLING_PLAN_NAMES.AGENCY:
      return "AGENCY";
    default:
      return "FREE";
  }
}

export function getPlan(id: string | null | undefined): PlanEntitlements {
  return PLANS[(id as PlanId) in PLANS ? (id as PlanId) : "FREE"];
}

/** Hour (shop local time) at which daily checks run on the Free plan. */
export const DAILY_CHECK_LOCAL_HOUR = 6;

/** Days of raw metric buckets kept. 28-day baseline + today + margin. */
export const METRIC_RETENTION_DAYS = 40;

/** Days after uninstall before all shop data is deleted (README decision). */
export const UNINSTALL_DELETE_AFTER_DAYS = 30;

/** Days of storefront test runs and change events kept (the longest plan history). */
export const DIAGNOSIS_HISTORY_DAYS = 30;
