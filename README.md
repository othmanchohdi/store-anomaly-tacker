# Store Anomaly Tracker

A Shopify embedded app that tells a merchant whether a drop in sales metrics comes from the store or from tracking, and what to check first.

- **Phase 1: alerts, read-only.**
- **Phase 3: approved fixes (this branch).** Diagnoses can suggest fixes (reconnect the app pixel, restore a test product, republish the previous theme, manual steps for ad platforms and checkout). Nothing changes without a staff approval, and only when `FIXES_ENABLED=true` and the store turned fixes on. Every change is logged with its before-state and can be rolled back. Checkout is never changed.
- **Phase 2: diagnosis.** Each alert gets a root-cause class, a confidence level, the evidence and ordered next checks, using a storefront step test, change history, a consent signal and seasonality. Claude or ChatGPT explains it on Growth and Agency. Read-only.

- **Setup:** see [SETUP.md](SETUP.md) (accounts, environment variables, deploy, testing).
- **Open decisions and things to verify:** see [OPEN-DECISIONS.md](OPEN-DECISIONS.md).
- **Phase 4 (online dashboard) and Phase 5 (phone app):** see [docs/PHASE-4-5.md](docs/PHASE-4-5.md) and [mobile/SETUP.md](mobile/SETUP.md).

Stack: React Router 7 with `@shopify/shopify-app-react-router`, App Bridge, Polaris web components, Prisma on PostgreSQL, Vercel (serverless and Cron), a web pixel extension for funnel events, Resend for email.

Built from Shopify's official React Router app template (MIT licence, see `TEMPLATE-LICENSE.md`).
