import "@shopify/shopify-app-react-router/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  BillingInterval,
  shopifyApp,
} from "@shopify/shopify-app-react-router/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";
import { BILLING_PLAN_NAMES, PLANS } from "./lib/plans";
import { onAppInstalled } from "./services/install.server";

/**
 * Billing plans (Shopify Billing API, recurring, 30-day interval, 7-day trial).
 * Prices come from app/lib/plans.ts and are PROPOSED, not final.
 * Alternative: switch to Shopify "managed pricing" in the Partner dashboard and
 * remove this block (see SETUP.md).
 */
const billing = {
  [BILLING_PLAN_NAMES.STARTER]: {
    trialDays: PLANS.STARTER.trialDays,
    lineItems: [
      { amount: PLANS.STARTER.priceUsd, currencyCode: "USD", interval: BillingInterval.Every30Days as const },
    ],
  },
  [BILLING_PLAN_NAMES.GROWTH]: {
    trialDays: PLANS.GROWTH.trialDays,
    lineItems: [
      { amount: PLANS.GROWTH.priceUsd, currencyCode: "USD", interval: BillingInterval.Every30Days as const },
    ],
  },
  [BILLING_PLAN_NAMES.AGENCY]: {
    trialDays: PLANS.AGENCY.trialDays,
    lineItems: [
      { amount: PLANS.AGENCY.priceUsd, currencyCode: "USD", interval: BillingInterval.Every30Days as const },
    ],
  },
};

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: ApiVersion.October26,
  scopes: process.env.SCOPES?.split(","),
  appUrl: process.env.SHOPIFY_APP_URL || "",
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  billing,
  future: {
    expiringOfflineAccessTokens: true,
  },
  hooks: {
    // Runs when the store installs (or re-authorizes) the app.
    afterAuth: async ({ session, admin }) => {
      await onAppInstalled(session.shop, admin);
    },
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] } : {}),
});

export default shopify;
export const apiVersion = ApiVersion.October26;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;

/** Test charges unless BILLING_TEST=false (set false only in production). */
export const BILLING_IS_TEST = process.env.BILLING_TEST !== "false";

export type AdminGraphql = {
  graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response>;
};
