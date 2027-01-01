# Handoff: Store Anomaly Tracker (status on Jan 1 2027)

This file is the starting point for anyone (Claude Code included) who picks up testing and bug fixing. It says what the product is, what was built, what is live, what was and wasn't tested, and what is left. Details live in the docs it links to; this file doesn't repeat them.

Written from the repository at `1c31a00` (main), the build notes kept during the work, and the Vercel project. Anything not checked directly is marked **(unverified)**.

---

## 1. What the product is

A Shopify embedded app for merchants. It watches the store's funnel (sessions, add to cart, reached checkout, orders) and ad-platform purchase counts, and when a metric drops it says whether the cause is **the store**, **the tracking** or **the traffic**, and what to check first.

| Phase | What it adds | State |
|---|---|---|
| 1. Alerts (read-only) | Check engine, app pixel, order history, GA4 / Google Ads / Meta / TikTok read-only, email + Slack alerts, Shopify Billing, 8 admin screens | On main, live |
| Admin redesign | All admin screens rebuilt with Polaris web components; Overview menu item above Anomalies | On main, live |
| 2. Diagnosis (read-only) | Root-cause class + confidence per alert, storefront step test, change history (theme webhooks + poll), consent signal, seasonality, optional AI explanation (Claude or ChatGPT) | On main, live |
| 3. Approved fixes | Fix suggestions (pixel reconnect, test product status, theme rollback, manual steps) with approval, preview, rollback and logs | On main, **off by default** (`FIXES_ENABLED` unset, per-store toggle off) |
| 4. Online dashboard | `/dashboard` on the same Vercel app, brand look, signed in with a one-time link from the admin page "Dashboard and phone" | On main, live |
| 5. Phone app | Expo (SDK 54) app in `mobile/`, pairing code, push notifications; read API at `/api/v1` | API live; the app itself was never built for a phone |

Product rule kept throughout: **no separate login**. Shopify admin is the login; the dashboard and phone get access from codes issued inside the embedded app.

## 2. Where things are documented

| Doc | What's in it |
|---|---|
| `README.md` | One-paragraph summary and stack |
| `SETUP.md` | Accounts, every environment variable, deploy, install on a dev store, Phase 2 and 3 switch-on steps, ad-platform apps, App Store prep, commands, project layout |
| `OPEN-DECISIONS.md` | Every open product decision, thresholds, conflicts found, and API details still to check against live accounts. Code markers: `TODO(open decision)` and `TODO(verify)` |
| `docs/PHASE-4-5.md` | Dashboard and phone app: sign-in design, read API, tests, open decisions (section 7), still to do (section 8) |
| `mobile/SETUP.md` | Expo, Apple, Google, push credentials, store listings |

Some docs still talk about "this branch", "the phase-3 branch" or "the phase-4-5 branch" (README, SETUP.md Phase 3 section, docs/PHASE-4-5.md, mobile/SETUP.md). All of that is merged into main now; read those lines as "main". Also, SETUP.md's Phase 1 list still calls Diagnoses a "Phase 2 placeholder"; it's a real screen now. Fixing that wording is a small cleanup task.

## 3. Architecture and key folders

Stack: React Router 7 + `@shopify/shopify-app-react-router`, App Bridge, Polaris web components (`s-*` elements, loaded from cdn.shopify.com), Prisma on PostgreSQL, Vercel (serverless functions + hourly Cron), a web pixel extension, Resend for email, Expo for the phone app. Built from Shopify's official React Router app template.

```
app/
  routes/app.*.tsx            embedded admin screens: _index/overview, anomalies, store, pixels,
                              diagnoses, fixes, connections, settings, access ("Dashboard and phone"), plans
  routes/app.tsx              admin menu (s-app-nav)
  routes/dashboard*.tsx       Phase 4 online dashboard (+ dashboard_.auth / logout / signed-out)
  routes/api.v1.*.tsx         Phase 5 read API (pair, me, overview, anomalies, metrics)
  routes/api.cron.tsx         hourly job (Vercel Cron, Bearer CRON_SECRET)
  routes/api.pixel.tsx        receives app pixel events
  routes/webhooks.*.tsx       app/uninstalled, app/scopes_update, shop/update, themes, compliance
  routes/oauth.$provider.callback.tsx   GA4 / Google Ads / Meta / TikTok / Search Console OAuth
  lib/engine/                 check engine: rules, baseline, reconcile, thresholds (pure, tested)
  lib/diagnosis/              Phase 2 classify, signals, synthetic test logic, AI prompt/parse
  lib/fixes/                  Phase 3 policy (what's allowed), proposals, recovery
  lib/connectors/parsers.ts   platform response parsers (GA4, Google Ads, Meta, TikTok, Search Console)
  services/connectors/        providers.server.ts (OAuth, account lists, data pulls per platform),
                              connections.server.ts (connect, tokens, refresh, sync)
  lib/client-auth.ts, client-views.ts   Phase 4-5 codes, sessions, JSON shapes
  lib/db-env.js               maps Vercel Prisma Postgres variables onto DATABASE_URL / DIRECT_URL
  services/*.server.ts        database, Shopify GraphQL, cron, alerts (email/Slack/push), fixes, AI, etc.
  dashboard/                  dashboard components, SVG charts, CSS
extensions/anomaly-pixel/     web pixel extension (uid committed in 1c31a00)
mobile/                       Expo app, own package.json, not part of the Vercel build (.vercelignore)
prisma/                       schema + 4 migrations (init, phase2_diagnosis, phase3_fixes, client_access)
scripts/with-db-env.mjs       wraps prisma commands so the db-env mapping applies
tests/                        vitest: unit tests + 2 Postgres integration tests
```

Key behaviours worth knowing before debugging:
- The hourly cron (`5 * * * *`) checks stores oldest-first and stops before the time limit. Free plan checks once a day at 06:00 store time.
- Funnel rules need about 3 weeks of pixel data (same-weekday baseline) and at least 100 sessions today. Order and platform rules use the 29 days of history loaded at install.
- Every Phase 3 write goes through `runFixAction` in `app/services/fixes.server.ts` and `app/lib/fixes/policy.ts`. Checkout is never changed.
- React 18 writes boolean `false` as the string `"false"` on custom elements, so Polaris boolean props are only set when true. Keep that pattern.

## 4. Environments and environment variables

| Where | What |
|---|---|
| GitHub | `othmanchohdi/store-anomaly-tacker` (note the spelling "tacker"). `main` is the only branch that matters. |
| Vercel | Team The Next Sprout, project `store-anomaly-tacker`. `main` auto-deploys to Production at `https://store-anomaly-tacker.vercel.app`. Framework preset is React Router (set in `vercel.json`). Build command `npm run vercel-build` runs migrations then the build. |
| Shopify | Partner app "Store Anomaly Tracker" (client ID in `shopify.app.toml`), installed on the development store `seorating-mowwbbwi`. Admin API version 2026-10. |
| Database | Vercel Prisma Postgres integration, variables prefixed `STORE_ANOMALY_TACKER_*`, **Production only**. |

Variables set in Vercel (names only, as of Jan 1): `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, `SCOPES` (= `read_orders,write_pixels,read_customer_events,read_themes`, Production + Preview), `ENCRYPTION_KEY`, `CRON_SECRET`, and the `STORE_ANOMALY_TACKER_*` database variables.

Not set yet: `RESEND_API_KEY`, `ALERT_FROM_EMAIL`, Google / Meta / TikTok credentials, `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `OPENAI_MODEL`, `EXPO_ACCESS_TOKEN` (optional), `FIXES_ENABLED` (off on purpose), `BILLING_TEST` (unset = test charges, correct for now). **(unverified: checked from build notes, not re-listed in Vercel today.)** The full list with meanings is in `SETUP.md` section 4 and `.env.example`.

Because the database variables are Production only, **preview deployments of other branches fail at `prisma migrate deploy`**. That's expected and protects the production database. To test a branch on Vercel, connect a separate database to Preview first.

Never commit `.env` files or secret values. `ENCRYPTION_KEY` must never change once real stores have connected platforms (stored tokens would become unreadable).

## 5. What's done and verified

Checked as part of the work on Jan 1 2027:
- **Tests:** on the merged main (`dd9276e`): `npm ci`, `npm run typecheck` pass; vitest **157/157** pass including both Postgres integration tests (`integration.db.test.ts`, `client-access.db.test.ts`); `prisma migrate diff` shows no drift; `VERCEL=1 npm run build` passes; pixel extension typechecks. Not re-run after `1c31a00` (a config-only commit).
- **Phone app (on the phase-4-5 branch before merge, `mobile/` unchanged since):** `npx tsc --noEmit`, `npx expo install --check`, `npx expo export` for iOS and Android all pass.
- **Vercel:** latest Production deploy (`1c31a00`) is READY. The merge deploy applied the 3 new migrations.
- **Live, in the dev store:** OAuth install works, sessions are created, all 8 original admin screens render with the redesign, the Anomalies filter works, the Overview menu item shows above Anomalies and highlights.
- **Live, outside Shopify:** `/dashboard` without a cookie shows the signed-out page with `frame-ancestors 'none'`; `/api/v1/me` without a token returns 401.
- **Shopify CLI deploy:** Chohdi ran `shopify app deploy` and committed the pixel extension `uid` (`1c31a00`).

## 6. What remains

### (a) Steps only Chohdi can do (his accounts)

1. **Approve the new permissions in the dev store.** After the deploy, open the app in `seorating-mowwbbwi` and approve `write_pixels`, `read_customer_events` and `read_themes`, then press **Connect pixel** in the setup guide on Overview. Until then the pixel can't connect: Vercel logs show "Access denied for webPixelCreate" on Jan 1, last at 13:06 UTC, which is before the deploy commit. **(unverified whether he has approved since.)**
2. **Resend** account + verified sending domain, then `RESEND_API_KEY` and `ALERT_FROM_EMAIL` in Vercel. Without them, email alerts and "Send test alert" can't work.
3. **AI keys** in Vercel if he wants explanations: `ANTHROPIC_API_KEY` (and optionally `AI_CLAUDE_MODEL`), or `OPENAI_API_KEY` + `OPENAI_MODEL`. Diagnoses work without them.
4. **Vercel plan:** hourly cron needs Vercel Pro (Hobby allows daily only). **(unverified which plan the team is on.)**
5. **Outside platform keys and reviews:** Google Cloud project + OAuth client (GA4, Google Ads, Search Console) + Ads developer token with Basic access, Meta app + `ads_read` review, TikTok app approval. SETUP.md section 7 has every variable, redirect URL and review, per platform.
6. **Phone app:** Expo account (`eas login`, `eas init`, `EAS_PROJECT_ID`), choose the iOS bundle ID and Android package (still the placeholder `com.example.anomalytracker` in `mobile/app.config.ts`; they can't change after the first store upload), Apple Developer membership, Google Play Console, Firebase project for Android push. See `mobile/SETUP.md`.
7. **Before launch:** protected customer data request (Order object), App Store listing, privacy policy and terms URLs, support email, `BILLING_TEST=false` in production, a Vercel Firewall rate-limit rule on `/api/v1/pair`, and Google's verification of the `analytics.readonly` and `adwords` scopes.
8. **To try Phase 3:** add `write_themes,write_products` to `shopify.app.toml` and `SCOPES`, `npm run deploy`, approve, set `FIXES_ENABLED=true` (Preview first is safest, which needs a Preview database), then turn it on per store in Settings. `write_themes` may need Shopify's exemption for public apps.

### (b) Open decisions

All in **`OPEN-DECISIONS.md`** and **`docs/PHASE-4-5.md` section 7**. The ones most likely to matter soon:
- Final prices (`app/lib/plans.ts`; placeholders Free $0, Starter $9, Growth $29, Agency $49) and Billing API vs. Shopify managed pricing.
- Thresholds in `app/lib/engine/thresholds.ts` and diagnosis weights in `app/lib/diagnosis/classify.ts` (starting values, to tune with beta stores).
- Data deletion after uninstall (~48 h via `shop/redact`, vs. 30 days in the original README) and one store per install on every plan (vs. roadmap's 3/10).
- AI: app-held keys, weekly limits, default model `claude-opus-5-6` (cost per explanation).
- Session lifetimes (dashboard 30 days, phone 90 days), push on every plan, phone app name and identifiers, QR pairing, staff identity on codes.
- From the design review: keep the setup guide visible through the 21-day baseline (currently yes), the Diagnoses example card, and Settings save-bar behaviour.

### (c) Known issues and untested areas

- **Pixel not connected on the dev store** until the permissions are approved (see a1). Everything funnel-related depends on it.
- **Never exercised live:** the disconnect confirmation and actions menu on Connections (no platform connected, all show "Setup needed" until their keys are set); the Settings save bar (settings weren't changed); anomaly rows with real data (none open); the Diagnoses, Fixes and "Dashboard and phone" screens inside the real admin (built and unit-tested, not opened in the dev store after the merge); the storefront step test against a real store; email, Slack and push delivery; any ad-platform OAuth; billing approval flow.
- **Written from API docs, not run live:** Google Ads API version and GAQL, Meta Graph version and pixel stats shape, TikTok metric names, ShopifyQL backfill columns (off by default), theme webhook payload fields, `themePublish` / `productUpdate` / `webPixelDelete` on 2026-10, `init.customerPrivacy.marketingAllowed` in the pixel sandbox. Full list in OPEN-DECISIONS.md.
- **Preview deploys have no database**, so every non-main branch shows a failed Vercel deploy. Expected (see section 4).
- **"Dashboard and phone" page** (`app/routes/app.access.tsx`) was built before the redesign and may not match the other screens' styling.
- **One Prisma pool timeout** was seen on the first cold request after the first deploy (session table); later queries worked. Watch for it.
- **Expo push receipts** aren't read (only the immediate tickets). JetBrains Mono isn't bundled in the phone app.
- **Not built:** theme code diff fixes, activity log + revert, discount tracker, accessibility and SEO alerts, ad-platform write fixes, headless-browser step test, trial AI limit, Support page, alert feedback button.
- **Stale branches** `phase-2`, `phase-3`, `phase-4-5` are still on GitHub, fully merged. Safe to delete when he's ready; left in place.
- **Old local copy:** the folder `store-anomaly-tracker/` in the Claude project files is an older Phase 1 snapshot. GitHub main is the source of truth.

### (d) Suggested test plan, one step at a time

Do these in the dev store unless noted. Stop and fix at the first failure.

1. `git pull`, `npm ci`, `npm test`, `npm run typecheck`, `npm run build`. All should pass as on Jan 1.
2. Open the app in the dev store, approve the new permissions, press **Connect pixel** on Overview. Check **Settings > Customer events** in the store lists "anomaly-pixel" as connected.
3. Visit the storefront, add to cart, start checkout. Within a minute, `MetricBucket` rows with `source = shopify_pixel` should appear (Prisma Studio with the production database, or the Pixels screen).
4. Overview: press **Run check now**. Check "Last check" updates and no error in Vercel runtime logs.
5. Walk every admin screen: Overview, Anomalies, Store, Pixels and events, Diagnoses, Fixes, Connections, Settings, Dashboard and phone, Plans. Note layout or load errors.
6. Settings: change one threshold, check the save bar appears, save, reload, confirm it stuck. Then discard a change and confirm it reverts.
7. Diagnoses: set the storefront password if the dev store has one, press **Run storefront test**, check each step's result.
8. Publish or edit a theme in the dev store; check a change event shows on Diagnoses (theme webhook).
9. After Resend is set up: Settings > **Send test alert**. Add a Slack webhook on a Growth test plan and test again.
10. Plans: start a plan in test mode; check the approval screen and that the plan shows afterwards.
11. Dashboard and phone: **Get a dashboard link** > Open the dashboard. Check Overview, Anomalies, Daily numbers; Sign out; then "Sign out everywhere" from the admin page.
12. To see alerts without waiting 3 weeks: seed a local database following `tests/integration.db.test.ts`, or `TEST_DATABASE_URL=... npm test`.
13. Connections: once a Google OAuth client exists, connect GA4, then test the disconnect confirmation.
14. Phase 3 (only after a8 and on a store you don't mind changing): approve one pixel reconnect fix, then roll it back; check both entries in the fix log.
15. Phone app (after a6): development build on a real phone, pair with a code, allow notifications, check the phone appears on the admin page, trigger a test push.
16. Uninstall and reinstall the app on the dev store: dashboard and phone sessions should be revoked, the pixel reconnected on reinstall.

## 7. How to run, test and deploy locally

Node `^22.20.0 || >=24.5.0`. Shopify CLI (`npm i -g @shopify/cli@latest`).

```bash
npm ci
npm test                                        # unit tests (DB tests skip without TEST_DATABASE_URL)
TEST_DATABASE_URL=postgresql://... npm test     # include the Postgres tests (throwaway database only)
npm run typecheck
npm run build
npm run dev        # Shopify CLI dev server with tunnel; needs DATABASE_URL and DIRECT_URL in .env
npm run deploy     # shopify app deploy: app config, scopes, webhooks, pixel extension
npx prisma migrate dev --name <change>   # new migration (locally, against a dev database)
```

Phone app: `cd mobile && npm ci && npx tsc --noEmit`, then see `mobile/SETUP.md`.

Deploying the web app = pushing to `main` (Vercel builds, runs migrations, goes live on Production). There is no staging. Be careful with migrations: they run against the production database on every deploy, so keep them additive.

Shopify config changes (`shopify.app.toml`: scopes, webhooks, URLs) only reach Shopify through `npm run deploy`, and a scope change also has to be added to `SCOPES` in Vercel and approved in each store.

## 8. Outside platform integrations (branch `integrations`, Jan 1 2027)

All five connections are built: GA4, Google Ads, Meta, TikTok and Google Search Console. They switch on by themselves when their variables are in Vercel (SETUP.md section 7). Tested with mocked responses only (`tests/connectors.test.ts`); no real account has connected yet.

What changed on this branch:
- **Search Console** is new: provider (OAuth `webmasters.readonly`, property list, auto-pick of the property matching the store's domain, final daily clicks and impressions), sync that re-reads 6 days and remembers the last final day (`Connection.extra.latestDataDate`), and the rule `seo_clicks:search_console` (30% drop, warning, impressions tell rankings/snippets apart from indexing). Settings has an "Organic search clicks drop" threshold.
- **GA4** now also reads daily `sessions`, with a new rule `session_tracking:ga4` (GA4 sessions halve while app pixel sessions, or orders, hold = GA4 tag problem). Overview shows a Sessions row when GA4 is connected.
- **Google Ads** lists client accounts under manager accounts, with names, and stores the login (`login-customer-id`) per merchant. Default API version `v26` (v22 was sunset).
- **Meta** default Graph version `v26.0`; ad-account pages followed (up to 4); Connections warns 10 days before the 60-day token ends.
- **TikTok** errors that arrive as HTTP 200 with a code are now caught; revoked tokens mark the connection "Needs reconnecting".
- **All platforms:** a refused or revoked token (401, `invalid_grant`, Meta code 190, TikTok 401xx) sets the connection to "Needs reconnecting" instead of failing silently each hour. Connections shows **Setup needed** plus the missing variable names when keys aren't set. Search Console counts toward the plan's connected-accounts limit.
- No database migration: everything fits the existing `Connection` and `MetricBucket` tables.

Still to verify against live accounts: see OPEN-DECISIONS.md "Needs checking against live accounts".

## 9. Git workflow notes

- **One place pushes to main at a time.** On Jan 1 several Claude sessions and Chohdi worked on the same repo; from now on testing and fixing happens in Claude Code on his machine. If a Claude session in the Claude app is asked to change code too, pull first and agree who pushes.
- Always `git pull --rebase` before committing. Never force-push main.
- Every push to main deploys to Production. For anything risky, use a branch, but remember its Vercel preview has no database (section 4), so test it locally.
- Migration names are timestamps; two branches must not reuse the same one (this happened once and was fixed by renaming `client_access` to `20270101050000`).
- Commit the pixel extension `uid` and any Shopify CLI edits to `shopify.app.toml` after `npm run deploy`.
