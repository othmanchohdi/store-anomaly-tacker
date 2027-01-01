# Store Anomaly Tracker

A Shopify embedded app that tells a merchant whether a drop in sales metrics comes from the store or from tracking, and what to check first. This is **Phase 1: alerts, read-only.** It never changes the store, ads or pixels.

- **Setup:** see [SETUP.md](SETUP.md) (accounts, environment variables, deploy, testing).
- **Open decisions and things to verify:** see [OPEN-DECISIONS.md](OPEN-DECISIONS.md).
- **Phase 4 (online dashboard) and Phase 5 (phone app):** see [docs/PHASE-4-5.md](docs/PHASE-4-5.md) and [mobile/SETUP.md](mobile/SETUP.md).

Stack: React Router 7 with `@shopify/shopify-app-react-router`, App Bridge, Polaris web components, Prisma on PostgreSQL, Vercel (serverless and Cron), a web pixel extension for funnel events, Resend for email.

Built from Shopify's official React Router app template (MIT licence, see `TEMPLATE-LICENSE.md`).
