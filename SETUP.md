# Store Anomaly Tracker: setup guide (Phases 1 to 3)

This guide takes the Phase 1 codebase from this folder to a working app on a Shopify development store, then to production. Steps marked **(you)** need your own accounts and can't be done for you.

## What Phase 1 does

- **Embedded Shopify app.** Merchants sign in with their Shopify admin account; there is no separate login. One store per install.
- **Screens** (Polaris web components, matching Shopify admin): Overview, Anomalies, Store, Pixels and events, Diagnoses, Fixes, Connections, Settings, Plans.
- **Data in:**
  - **App pixel** (`extensions/anomaly-pixel`): counts sessions, sessions with an add to cart, sessions that reached checkout, and completed checkouts. It sends no customer data. It loads only with analytics consent.
  - **Shopify orders** (Admin API): only each order's creation time, counted per hour. On install, 29 days of history are loaded so order-based checks work on day one.
  - **GA4, Google Ads, Meta, TikTok, Google Search Console**: read-only OAuth. Daily purchase counts (Meta: hourly pixel stats), GA4 sessions, and Search Console organic clicks and impressions. Setup in section 7.
- **Check engine** (`app/lib/engine`, pure code, fully unit-tested):
  - Baseline: the same weekday over the last 28 days (median of the 4 days), measured up to the same hour of the day, so hourly checks compare like with like.
  - Rules only run when the store has at least 100 sessions today (so far).
  - 24-hour cooldown per metric; an open anomaly is updated rather than duplicated.
  - Anomalies resolve after 2 consecutive days within the rule.
  - Pixel-mismatch rule: tracked events falling while orders hold steady is classed as a **tracking** problem, not a store problem.
- **Alerts**: email (Resend) on every plan; Slack (incoming webhook) on Growth and Agency. One message per check run, listing every new anomaly.
- **Schedule**: Vercel Cron calls `/api/cron` every hour. Hourly checks on Starter and up; one daily check at 06:00 store time on Free.
- **Billing**: Shopify Billing API, recurring every 30 days, 7-day trial once per store. Prices are the README's proposed prices.

| Rule | Metric key | Default | Classed as |
|---|---|---|---|
| Add-to-cart rate drop vs baseline | `add_to_cart_rate` | 25% | Tracking if orders hold (within ±15%), otherwise storefront |
| Reached-checkout rate drop | `reached_checkout_rate` | 25% | Same as above |
| Conversion rate drop (orders / sessions) | `conversion_rate` | 20% | Traffic mix if sessions rose 20%+, otherwise storefront |
| Platform purchases fall while orders hold (yesterday) | `pixel_health:<source>` | 50% | Tracking |
| App pixel sessions collapse while orders hold (today) | `pixel_health:shopify_pixel` | 50% | Tracking |
| Platform purchases per Shopify order leave the band (yesterday) | `platform_ratio:<source>` | 0.5 to 1.3 | Tracking (duplicate or gap) |
| GA4 sessions fall while store sessions (or orders) hold (yesterday) | `session_tracking:ga4` | 50% | Tracking |
| Organic search clicks fall (last day with final Search Console data) | `seo_clicks:search_console` | 30% | Traffic (warning); impressions tell rankings/snippets apart from indexing |

Every threshold can be changed per store in Settings (the ratio band and steady band in code for now).

## 1. Accounts you need (you)

1. **Shopify Partner account**: the TheNextSprout Partner organization, plus a development store for testing.
2. **Vercel** account. A **Pro** plan is needed for hourly cron jobs and the 5-minute cron time limit; Hobby only allows daily cron jobs.
3. **PostgreSQL** database: Neon or Supabase, both available from the Vercel Marketplace.
4. **Resend** account with a verified sending domain (for alert emails). Any email provider works if you change `sendEmail()` in `app/services/alerts.server.ts`.
5. Later, for ad platforms: Google Cloud project, Google Ads developer token, Meta developer app, TikTok for Business developer app (see step 7).

## 2. Create the app in the Partner dashboard (you)

1. In the TheNextSprout Partner dashboard: **Apps > Create app > Create app manually**. Name it "Store Anomaly Tracker".
2. Note the **Client ID** and **Client secret**.
3. On your computer, in this folder:
   ```bash
   npm install
   npm install -g @shopify/cli@latest
   npm run config:link      # choose the app you just created; fills client_id in shopify.app.toml
   ```

## 3. Database (you)

1. Either of these works:
   - **Vercel's Prisma Postgres integration** (Vercel > Project > Storage). Nothing to copy: it creates `<PREFIX>_DATABASE_URL` (direct) and `<PREFIX>_DATABASE_URL_POOLED` (pooled), and the app maps them onto `DATABASE_URL` / `DIRECT_URL` itself (`app/lib/db-env.js`, adding `pgbouncer=true` to the pooled one). If the project ever has more than one such prefix, set `DATABASE_ENV_PREFIX` to the one to use. Connect it to every environment you deploy (Production, and Preview if you use preview builds).
   - **Neon, Supabase or any Postgres.** Set two variables yourself:
     - `DATABASE_URL`: the **pooled** connection (with `pgbouncer=true` on Neon).
     - `DIRECT_URL`: the **direct** connection, used for migrations.
   `DATABASE_URL` / `DIRECT_URL`, when set, always win over the integration's variables.
2. Migrations run automatically on each Vercel build (`npm run vercel-build` runs `prisma migrate deploy`). To run them by hand: `npx prisma migrate deploy`.

## 4. Vercel project and environment variables (you)

1. Push this folder to a Git repository and import it in Vercel, or run `vercel` from this folder. Vercel detects React Router; `vercel.json` sets the build command and the hourly cron.
2. Add these environment variables in **Vercel > Project > Settings > Environment Variables**:

| Variable | Required | What it is |
|---|---|---|
| `SHOPIFY_API_KEY` | Yes | Client ID from the Partner dashboard |
| `SHOPIFY_API_SECRET` | Yes | Client secret |
| `SHOPIFY_APP_URL` | Yes | Your Vercel URL, e.g. `https://store-anomaly-tacker.vercel.app` |
| `SCOPES` | Yes | `read_orders,write_pixels,read_customer_events,read_themes` (must match `shopify.app.toml`; `read_themes` is new in Phase 2) |
| `DATABASE_URL` | Yes, unless you use the Prisma Postgres integration | Pooled Postgres URL |
| `DIRECT_URL` | Yes, unless you use the Prisma Postgres integration | Direct Postgres URL |
| `ENCRYPTION_KEY` | Yes | 32 random bytes, base64: `openssl rand -base64 32`. Encrypts ad tokens and Slack URLs. Never change it after launch, or stored tokens can't be read. |
| `CRON_SECRET` | Yes | Long random string. Vercel Cron sends it automatically. |
| `RESEND_API_KEY` | Yes, for email | From Resend |
| `ALERT_FROM_EMAIL` | Yes, for email | e.g. `Store Anomaly Tracker <alerts@thenextsprout.com>` (domain verified in Resend) |
| `BILLING_TEST` | No | Leave unset while testing (test charges). Set to `false` only in production. |
| `SHOPIFY_APP_HANDLE` | No | The app handle in admin URLs, if different from the client ID. Used in email links. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | For GA4, Google Ads and Search Console | Google OAuth client |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | For Google Ads | From the Google Ads API Center |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | No | Manager account id, if you access client accounts through one |
| `GOOGLE_ADS_API_VERSION` | No | Default `v26` (v23 to v26 were live on Jan 1 2027; each is sunset about a year after release). |
| `META_APP_ID`, `META_APP_SECRET` | For Meta | Meta developer app |
| `META_GRAPH_VERSION` | No | Default `v26.0` (newest on Jan 1 2027; v25.0 works until Jul 2028). |
| `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET` | For TikTok | TikTok for Business developer app |
| `ENABLE_SHOPIFYQL_BACKFILL` | No | `true` to backfill funnel history from Shopify analytics (see "Optional" below) |
| `PIXEL_MAX_EVENTS_PER_MINUTE` | No | Per-store cap on pixel events, default 6000 |
| `ANTHROPIC_API_KEY` | For Claude explanations (Phase 2) | Anthropic API key. Without it, diagnoses still work; only the AI explanation is missing. |
| `AI_CLAUDE_MODEL` | No | Claude model for explanations. Default `claude-opus-5-6` (needs 30-day data retention on the Anthropic account). |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | For ChatGPT explanations (Phase 2) | Both needed. No model default: choose it in the OpenAI account. |
| `ENABLE_EVENTS_API` | No | `true` to record app installs and updates from the Admin API events feed. Unverified, off by default. |
| `FIXES_ENABLED` | No | `true` lets stores turn on approved fixes (Phase 3). Off by default: the app only suggests. |

| `EXPO_ACCESS_TOKEN` | No | Phase 5 phone push. Only if you turn on Enhanced push security in Expo (see `mobile/SETUP.md`). |

A platform whose variables are missing shows **Setup needed** on the Connections page, with the names of the missing variables, and its Connect button is turned off; the rest of the app works. Section 7 lists what each platform needs.

3. Deploy. Check that `https://store-anomaly-tacker.vercel.app/` shows the landing page.

## 5. Point the Shopify app at Vercel and deploy its config (you)

1. In `shopify.app.toml`, replace `https://store-anomaly-tacker.vercel.app` (in `application_url` and `redirect_urls`) with your Vercel URL.
2. Run:
   ```bash
   npm run deploy      # shopify app deploy: pushes the app config, webhooks and the app pixel
   ```
   This creates a new app version in the Partner dashboard. The first deploy adds a `uid` to `extensions/anomaly-pixel/shopify.extension.toml`; commit that change.

## 6. Install on a development store and test (you)

1. Partner dashboard > your app > **Test your app** > choose the development store > install.
2. On install the app: saves the store, connects the app pixel, and loads 29 days of order history. Open the app: Overview should show "Last check: never" and the baseline banner.
3. In the store admin, **Settings > Customer events** should list "anomaly-pixel" as connected.
4. Visit the storefront, add something to the cart and start checkout. Within a minute, rows appear in the `MetricBucket` table (`source = shopify_pixel`).
5. Settings > **Send a test alert** checks email delivery.
6. **Run check now** on Overview syncs orders and runs the checks. Funnel checks wait for the baseline (the pixel needs about 3 weeks of data); order and platform checks use history loaded at install.
7. To test alerts without waiting 3 weeks, seed data in a local database with the integration test as a model (`tests/integration.db.test.ts`).

Local development instead of Vercel: `npm run dev` (Shopify CLI tunnel). Set `DATABASE_URL` and `DIRECT_URL` in `.env` to a local Postgres first.

## 7. Outside platforms: developer apps and keys (you)

All five connections are built and tested against mocked API responses (`tests/connectors.test.ts`). They have not run against real accounts yet. Each one turns on by itself once its variables are set in Vercel and the app is redeployed (Vercel picks up new variables on the next deploy: push a commit or press Redeploy).

Use your real app URL in the redirect URLs below. For the current Production app that's `https://store-anomaly-tacker.vercel.app`. The redirect URL must match `SHOPIFY_APP_URL` exactly, character for character.

### Summary

| Platform | Developer app to create | Vercel variables | Redirect URL to register | Approval to request |
|---|---|---|---|---|
| Google Analytics 4 | Google Cloud project + OAuth client (shared with the two below) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `/oauth/ga4/callback` | Google OAuth verification for `analytics.readonly` |
| Google Ads | Same Google OAuth client + a Google Ads manager account for the developer token | the two above + `GOOGLE_ADS_DEVELOPER_TOKEN` (optional `GOOGLE_ADS_LOGIN_CUSTOMER_ID`, `GOOGLE_ADS_API_VERSION`) | `/oauth/google_ads/callback` | Developer token **Basic access** (Explorer/Test access only reads test accounts); Google verification for `adwords` |
| Google Search Console | Same Google OAuth client | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | `/oauth/search_console/callback` | Google verification for `webmasters.readonly` |
| Meta (Facebook and Instagram ads) | Meta app, type Business, with Facebook Login for Business and Marketing API | `META_APP_ID`, `META_APP_SECRET` (optional `META_GRAPH_VERSION`) | `/oauth/meta/callback` | App Review for **ads_read** (Advanced access) + Business Verification |
| TikTok Ads | TikTok for Business developer app | `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET` | `/oauth/tiktok/callback` | TikTok app approval with the **Reporting** scope (plus Ad Account Management to read advertiser names) |

Full redirect URLs for Production:
```
https://store-anomaly-tacker.vercel.app/oauth/ga4/callback
https://store-anomaly-tacker.vercel.app/oauth/google_ads/callback
https://store-anomaly-tacker.vercel.app/oauth/search_console/callback
https://store-anomaly-tacker.vercel.app/oauth/meta/callback
https://store-anomaly-tacker.vercel.app/oauth/tiktok/callback
```

Set every variable for **Production** (and Preview too if you later give Preview its own database). Never commit the values.

### Google: GA4, Google Ads and Search Console (one OAuth client)

1. [Google Cloud Console](https://console.cloud.google.com/): create a project (for example "Store Anomaly Tracker").
2. APIs & Services > Library: enable **Google Analytics Data API**, **Google Analytics Admin API**, **Google Ads API** and **Google Search Console API**.
3. Google Auth Platform (OAuth consent screen): user type **External**; app name, support email, logo, home page, privacy policy and terms URLs; authorised domain `vercel.app` now, your own domain later. Add the scopes `https://www.googleapis.com/auth/analytics.readonly`, `https://www.googleapis.com/auth/adwords` and `https://www.googleapis.com/auth/webmasters.readonly`.
4. While the app is in **Testing**, add your own Google account (and any test merchants) as test users. Only they can connect, and their refresh tokens expire after 7 days. Move to **In production** and submit for **verification** before launch: all three scopes are sensitive, so Google reviews a demo video of the connect flow and the privacy policy.
5. Clients > Create client > **Web application**. Authorised redirect URIs: the three Google URLs above. Copy the **Client ID** into `GOOGLE_CLIENT_ID` and the **Client secret** into `GOOGLE_CLIENT_SECRET`.
6. Google Ads developer token: sign in to a Google Ads **manager account** (create one if needed), open **Admin > API Center**, accept the terms and copy the developer token into `GOOGLE_ADS_DEVELOPER_TOKEN`. A new token has test access only; apply for **Basic access** in the same screen (Google asks how the app uses the API: read-only reporting of conversions). Until then it only reads test accounts.
7. Optional: `GOOGLE_ADS_LOGIN_CUSTOMER_ID` (your manager account id, digits only). The app already stores, per merchant, which login reaches their account, so this is only a fallback.

What the app reads:
- **GA4**: the merchant picks a property. Daily `purchase`, `add_to_cart`, `begin_checkout` event counts and `sessions` (Data API `runReport`). Used for purchase-event health, orders vs. GA4 purchases, and the new **GA4 sessions vs. store sessions** check.
- **Google Ads**: the merchant picks an account; manager accounts are expanded into their client accounts with names. Daily conversions by category (GAQL on `customer`, `searchStream`). Used for orders vs. conversions.
- **Search Console**: the property that matches the store's domain is picked automatically (a domain property first); otherwise the merchant picks. Daily organic clicks and impressions, **final data only** (`dataState: final`), usually up to 3 days ago. Used for the new **organic search clicks** alert. Search Console days are Pacific Time.

### Meta

1. [developers.facebook.com](https://developers.facebook.com/apps): Create app > type **Business**, linked to your Business portfolio (TheNextSprout).
2. Add the products **Facebook Login for Business** and **Marketing API**.
3. Facebook Login for Business > Settings: add `https://store-anomaly-tacker.vercel.app/oauth/meta/callback` to **Valid OAuth Redirect URIs**; keep "Use Strict Mode for redirect URIs" on.
4. App settings > Basic: copy **App ID** into `META_APP_ID` and **App secret** into `META_APP_SECRET`; add privacy policy and terms URLs, app icon and category.
5. App Review > Permissions and features: request **Advanced access** for `ads_read`, with a screencast of the Connections flow. Complete **Business Verification** for the portfolio. Until approved, only people with a role on the app (admins, developers, testers) can connect.
6. Switch the app to **Live** mode after approval.

What the app reads: the merchant picks a pixel (listed under their ad accounts). Hourly pixel event counts (`/{pixel-id}/stats?aggregation=event`: `Purchase`, `AddToCart`, `InitiateCheckout`), independent of ad attribution. Meta user tokens last about 60 days and can't be refreshed: the Connections page warns 10 days before the end, and "Needs reconnecting" shows after.

### TikTok

1. [TikTok API for Business](https://business-api.tiktok.com/portal/apps): register as a developer with your TikTok for Business account, then **Create an app**.
2. Advertiser redirect URL: `https://store-anomaly-tacker.vercel.app/oauth/tiktok/callback`.
3. Scopes: **Reporting** (required) and **Ad Account Management** (to show advertiser names; without it the app shows "Advertiser 123…").
4. Submit the app for review. After approval, copy the **App ID** into `TIKTOK_APP_ID` and the **Secret** into `TIKTOK_APP_SECRET`.

What the app reads: the merchant approves one or more advertisers and picks one. Daily `complete_payment`, `web_event_add_to_cart` and `initiate_checkout` from the integrated report (`report/integrated/get`, `AUCTION_ADVERTISER`). TikTok tokens don't expire; a revoked token shows "Needs reconnecting".

### After you set the keys

1. Redeploy, open the app in the dev store, go to **Connections**. The platform's badge changes from **Setup needed** to a **Connect** button.
2. Connect with your own account. You come back to Connections; if the login sees several accounts, pick one. The first sync loads 29 days.
3. Check "Last sync" under the platform, and the comparison table on Overview the next day.
4. Anything that fails shows its error under the platform. Vercel runtime logs show `oauth callback failed` with the platform's message.

## 8. Before App Store submission (you)

- **Protected customer data**: Partner dashboard > API access > request access to protected customer data for the Order object. The app reads only order creation times and stores no personal data; say so in the request. Shopify lists this as the main launch risk in the roadmap.
- App listing, icon (from the design canvas), support email, privacy policy and terms URLs, under the TheNextSprout organization.
- Set `BILLING_TEST=false` in production.
- Check the pricing decision: this code uses the Billing API. If you prefer Shopify's **managed pricing** (plans set in the Partner dashboard), remove the `billing` block in `app/shopify.server.ts` and the Plans page actions, and read the active plan from the subscription instead.
- Submit for review.

## Phase 2: diagnosis (you)

Phase 2 adds a diagnosis to every open alert. It only reports; it never changes the store.

What it does:
- **Root-cause class and confidence.** `app/lib/diagnosis/classify.ts` weighs the Phase 1 rule's result, the storefront test, recent store changes, the consent signal and seasonality, and picks storefront break, tracking break, traffic or campaign change, seasonality or unknown, with high, medium or low confidence. Weights are in `DIAGNOSIS_WEIGHTS`.
- **Storefront step test.** `app/services/synthetic.server.ts` walks product page, add to cart, cart and checkout start with plain web requests (no browser). It stops at the redirect into checkout, enters no contact or payment details, so it creates no order, and it clears its own cart. It runs every 6 hours on hourly plans, daily on Free, and right after a new alert. Password-protected development stores need the storefront password in Settings.
- **Change history.** Theme publishes and edits from the `themes/publish` and `themes/update` webhooks, plus an hourly poll of the live theme, and the app's own pixel reconnects. App installs and updates only with `ENABLE_EVENTS_API=true` (unverified).
- **Consent and privacy signal.** The share of Shopify orders the app pixel saw, and the share of sessions with marketing consent (new `consent_m` pixel event).
- **Known tracking gaps.** The storefront test notes accelerated checkout buttons and slide-out carts, which can skip funnel events.
- **AI explanation** (Growth and Agency). Claude or ChatGPT, per store in Settings, explains the diagnosis and drafts steps. It receives only metric values and the engine's result, no customer data and no staff names. Each diagnosis stores the model and prompt version. Results are cached by input hash; weekly limits are in `AI_WEEKLY_LIMITS`.

To turn it on:
1. Add `read_themes` to `SCOPES` in Vercel (it is already in `shopify.app.toml`).
2. Optional: add `ANTHROPIC_API_KEY` (and `OPENAI_API_KEY` with `OPENAI_MODEL` for ChatGPT).
3. Deploy (the migration `20270101020000_phase2_diagnosis` runs on build; it only adds tables and nullable columns).
4. Run `npm run deploy` so Shopify gets the new scope, webhooks and pixel version, then open the app in the store and approve the new permission.
5. Open **Diagnoses** and press **Run storefront test**.

## Phase 3: approved fixes (you)

Phase 3 turns some diagnoses into fix suggestions. **The app never changes a store unless all of these are true:** `FIXES_ENABLED=true` in Vercel, the store turned on "Allow the app to make changes I approve" in Settings, the store granted the fix's permission, and a staff member ticked the confirmation and approved that one fix. Checkout is never changed by the app.

| Fix | When it's suggested | Approval | Rollback |
|---|---|---|---|
| Reconnect the app pixel | Tracking break and the app's own pixel is not connected | One click | Deletes the pixel again, or restores its previous settings |
| Set the test product back to Active | Storefront test fails on the product page and the product is draft or archived | Per change (before and after shown) | Sets the previous status |
| Republish the previous theme | Storefront break with a theme publish before the drop | Preview first, then a second approval to publish | Republishes the theme that was live |
| Ad platform pixel steps | Tracking break on GA4, Meta, Google Ads or TikTok | Manual: the merchant follows the steps | None |
| Checkout steps | Storefront test can't reach checkout | Manual only, never automated | None |

How it's built:
- `app/lib/fixes/policy.ts` decides whether an action is allowed (switches, confirmation, scopes, approval mode, checkout guard, rollback window). Every write goes through `runFixAction` in `app/services/fixes.server.ts`.
- Before any write the app re-reads the store; if it no longer matches what the fix was suggested for, the fix is refused as stale.
- Every suggestion, approval, change, rollback and recovery check is written to the append-only `FixLog`, with the before and after state. A rollback is a new entry; history is never edited.
- Recovery: an applied fix is "recovered" when its alert closes after the fix, and "not recovered" if the alert is still open 72 hours later.
- The approver is recorded from Shopify's session token as "Staff member <id>". Names aren't stored.

To turn it on for testing:
1. Deploy the `phase-3` branch (migration `20270101040000_phase3_fixes` only adds a column and two tables).
2. Add `write_themes,write_products` to `scopes` in `shopify.app.toml` and to `SCOPES` in Vercel, then `npm run deploy` and approve the new permissions in the store. `write_themes` may need Shopify's approval for public apps; check before launch.
3. Set `FIXES_ENABLED=true` in Vercel (Preview first is safest), redeploy, then tick "Allow the app to make changes I approve" in Settings.
4. Open **Fixes**.

## Optional: funnel history on day one (ShopifyQL)

By default, funnel checks start once the app pixel has about 3 weeks of same-weekday data. To backfill funnel history from Shopify's own analytics instead:
1. Add `read_reports` to `scopes` in `shopify.app.toml` and `SCOPES`.
2. Get Shopify's approval for **Level 2 protected customer data** (required by `shopifyqlQuery`).
3. Set `ENABLE_SHOPIFYQL_BACKFILL=true`.
This code path is written but not yet run against a live store: verify the ShopifyQL column names first (`app/services/shopifyql.server.ts`).

## Project layout

```
app/
  lib/engine/        check engine: rules, baseline, reconcile, copy (pure, tested)
  lib/connectors/    response parsers for GA4, Google Ads, Meta, TikTok (pure, tested)
  lib/               time zones, plans, alert email/Slack builders, pixel payload parser
  services/          database, Shopify, ad-platform, alert and scheduler code (*.server.ts)
  routes/            screens (app.*), webhooks, /api/pixel, /api/cron, /oauth/:provider/callback
  routes/dashboard*  Phase 4 online dashboard; routes/api.v1.*  Phase 5 read API for the phone app
  dashboard/         dashboard components, charts and styles (brand look)
extensions/anomaly-pixel/   the app pixel (web pixel extension)
mobile/              Phase 5 phone app (Expo), its own package.json and SETUP.md
docs/PHASE-4-5.md    Phase 4 and 5 architecture and decisions
prisma/              schema and migrations (PostgreSQL)
tests/               unit tests + database integration test
```

## Commands

```bash
npm test                  # unit tests
TEST_DATABASE_URL=postgresql://... npm test   # also runs the database integration test (use a throwaway database)
npm run typecheck
npm run build
npm run dev               # Shopify CLI dev server with tunnel
npm run deploy            # push app config and the pixel extension to Shopify
```

## Scaling notes

- The hourly job processes stores oldest-check-first and stops before the time limit; stores not reached run next hour. Past a few hundred stores, move per-store work to a queue (Vercel Queues, Inngest or QStash) and keep `/api/cron` as the dispatcher.
- Each pixel event is one upsert into an hourly counter. Very busy stores may need batching in a queue or Redis in front of Postgres.
- The pixel endpoint checks each store's secret key and caps events per minute per instance. The key is visible in the storefront (as with any pixel), so numbers can't be fully trusted against deliberate tampering; the checks rely on large relative changes, which limits the impact.
