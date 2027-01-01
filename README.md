# Store Anomaly Tracker

A Shopify embedded app that tells a merchant whether a drop in sales metrics comes from the store or from tracking, and what to check first.

- **Phase 1: alerts, read-only.**
- **Phase 2: diagnosis (this branch).** Each alert gets a root-cause class, a confidence level, the evidence and ordered next checks, using a storefront step test, change history, a consent signal and seasonality. Claude or ChatGPT explains it on Growth and Agency. Still read-only: it never changes the store, ads or pixels.

- **Setup:** see [SETUP.md](SETUP.md) (accounts, environment variables, deploy, testing).
- **Open decisions and things to verify:** see [OPEN-DECISIONS.md](OPEN-DECISIONS.md).

Stack: React Router 7 with `@shopify/shopify-app-react-router`, App Bridge, Polaris web components, Prisma on PostgreSQL, Vercel (serverless and Cron), a web pixel extension for funnel events, Resend for email.

Built from Shopify's official React Router app template (MIT licence, see `TEMPLATE-LICENSE.md`).
