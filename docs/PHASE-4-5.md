# Phase 4 (online dashboard) and Phase 5 (phone app)

Branch `phase-4-5`. Built on top of Phase 1 (`main` as of commit `80a142d`). Nothing here changes the live app until the branch is merged and deployed.

- **Phase 4:** an online dashboard at `/dashboard` on the same Vercel app, in the brand look (not Polaris).
- **Phase 5:** an Expo (React Native) phone app in `mobile/`, with push notifications for new anomalies.

Both are read-only, like Phase 1.

## 1. How merchants sign in without a separate login

The product rule is "no separate Anomaly Tracker login: Shopify admin is the login". The dashboard and the phone app follow it by getting their access **from inside the embedded app**, where the merchant is already authenticated by Shopify.

A new admin page, **Dashboard and phone** (`/app/access`), hands out one-time codes:

| Client | What the merchant does | Code | Lifetime of the code | Session after redeeming |
|---|---|---|---|---|
| Online dashboard | Clicks "Get a dashboard link", then "Open the dashboard" (new tab) | random 32-character link code | 2 minutes, one use | httpOnly cookie `sat_dash`, 30 days, extended by use |
| Phone app | Clicks "Show a pairing code", types it into the phone app | 8 characters, `ABCD-EFGH` (no 0/O/1/I/L) | 10 minutes, one use | bearer token in the phone's Keychain / Keystore, 90 days, extended by use |

Details:

- Only SHA-256 hashes of codes and tokens are stored (`AccessCode`, `ClientSession` tables). A database leak does not give working tokens.
- A code is claimed atomically (`updateMany ... where usedAt is null`), so it can't be used twice.
- Sessions are listed on the same admin page, with **Remove** per device and **Sign out everywhere**.
- Uninstalling the app revokes every session and deletes pending codes at once (`webhooks.app.uninstalled.tsx`). The `shop/redact` deletion removes the rows with the store.
- At most 20 active sessions per store and kind; the least recently used one is signed out past that.
- The dashboard cookie is `HttpOnly; SameSite=Lax; Secure`. The only write on the dashboard is Sign out (a POST form), which SameSite covers. Dashboard pages send `X-Frame-Options: DENY`, `Cache-Control: private, no-store` and `noindex`.
- Anyone with access to the app in Shopify admin can issue codes. The app uses offline tokens, so it doesn't know which staff member clicked. Per-staff identity would need online tokens (later, with team seats on Agency).

## 2. Read API for the phone app

All under `/api/v1`, JSON, `Cache-Control: no-store`. Every route except `pair` needs `Authorization: Bearer <token>`. A missing, revoked or expired token gets `401 {"error":"unauthorized","message":...}`, which the phone treats as "pair again".

| Method and path | What it returns |
|---|---|
| `POST /api/v1/pair` | `{code, deviceName?, platform?, pushToken?}` → `{token, expiresAt, shop:{domain,name}}` |
| `GET /api/v1/me` | store and this phone's settings (notifications on/off, push token registered) |
| `PATCH /api/v1/me` | `{pushToken?: string\|null, pushAlerts?: boolean, deviceName?: string}` |
| `DELETE /api/v1/me` | unlinks this phone (204) |
| `GET /api/v1/overview` | headline, counts, the three funnel tiles from the last check, 5 newest open anomalies, connection status |
| `GET /api/v1/anomalies?status=open\|resolved\|all&limit=20&cursor=` | newest first, with `nextCursor` |
| `GET /api/v1/anomalies/:id` | one anomaly and the alerts sent for it |
| `GET /api/v1/metrics?days=14` | daily sessions, add to cart, reached checkout, orders and rates (1 to 35 days, store time zone) |

The dashboard doesn't call this API: its server loaders call the same functions directly (`app/services/client-data.server.ts`), so both always show the same numbers. JSON shapes live in `app/lib/client-views.ts` (`CLIENT_API_VERSION = 1`) and are mirrored in `mobile/src/lib/api.ts`.

## 3. Online dashboard (Phase 4)

Routes in `app/routes/dashboard*.tsx`, components and styles in `app/dashboard/`.

- **Overview:** one-line health headline, the three funnel tiles, open anomalies, and four 14-day charts (sessions, orders, add-to-cart rate, conversion rate).
- **Anomalies:** Open / Resolved / All with paging; each anomaly page shows observed vs. baseline, likely cause, what to check first, and which alerts were sent.
- **Daily numbers:** 28 days of funnel counts and rates, in the store's time zone.
- Brand tokens from the design system (teal `#0E7C7B` / `#2DD4BF` dark, ink `#0B1F2A`, Inter, JetBrains Mono), light and dark mode, works on a phone browser. Charts are plain SVG: no new npm package.
- Signed-out and expired-link pages explain how to get back in from Shopify admin.

## 4. Phone app (Phase 5)

Expo app in `mobile/` (its own `package.json`, not part of the Vercel build; `.vercelignore` skips it).

- Screens: Pair, Overview, Anomalies (with filters and paging), Anomaly detail, Settings (notifications on/off, unlink). Pull to refresh, refresh when the app comes back to the foreground, light and dark mode.
- The session token is stored with `expo-secure-store`.
- Push notifications: after pairing, the app asks for permission, gets an Expo push token and sends it to `PATCH /api/v1/me`. Tapping a notification opens that anomaly.
- Server side, `deliverAlerts()` now also calls `deliverPush()` (`app/services/push.server.ts`): one notification per paired phone per check, through Expo's push service, logged in `AlertDelivery` with channel `push`. The existing 24-hour cooldown per metric applies to push like email. Tokens Expo reports as `DeviceNotRegistered` are cleared.
- App icons in `mobile/assets/` were drawn from the design-system icon (teal tile, white line, coral marker).
- Setup steps (Expo, Apple, Google, push credentials, store listings) are in [`mobile/SETUP.md`](../mobile/SETUP.md). They are all yours: no account was created.

## 5. Files changed outside the new folders

Kept small, because the admin redesign and Phases 2 and 3 are being built on other branches:

- `prisma/schema.prisma` and new migration `20270101020000_client_access`: tables `AccessCode`, `ClientSession`.
- `app/services/alerts.server.ts`: a push step after email and Slack.
- `app/routes/webhooks.app.uninstalled.tsx`: revokes client sessions.
- `app/services/cron.server.ts`: purges stale codes and sessions ended over 30 days ago.
- `app/routes/app.tsx`: one nav link, "Dashboard and phone".
- `tsconfig.json`: excludes `mobile/` (it has its own).
- `app/entry.server.tsx`: dashboard pages can't be framed (`frame-ancestors 'none'`), since Shopify's default header allows framing by Shopify admin.

Checked on Jan 1 2027: the branch merges into `main` at `2398524` (admin redesign) with no conflict. The new "Dashboard and phone" admin page still uses the Phase 1 layout, so it may need the redesign's styling.

## 6. Tested

Run on Jan 1 2027 after installing the packages (`npm ci` at the root, `npm install` in `mobile/`):

- `npm test` (vitest): 93 tests pass, including the 40 new ones: sign-in codes and cookies (`client-auth.test.ts`), API shapes, paging and daily series (`client-views.test.ts`), push messages and Expo tickets (`push-message.test.ts`), chart geometry (`dashboard-chart.test.ts`), the phone app's API client and formatting (`mobile-lib.test.ts`). The root tests don't need the phone app's packages.
- `npm run typecheck` and `npm run build` pass, also with the Vercel preset (`VERCEL=1`).
- Local server check with the production build: `/dashboard` without a cookie redirects to the signed-out page, an expired or missing link code does too, `/api/v1/*` without a token returns 401 JSON, a malformed pairing code returns 400, and dashboard pages send `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
- Phone app: `npx tsc --noEmit` passes, `npx expo install --check` reports the versions match SDK 54 (checked offline against Expo's bundled list), and `npx expo export` bundles the JavaScript for iOS and Android.
- **Not run:** the database test `client-access.db.test.ts` (it needs a PostgreSQL server: `TEST_DATABASE_URL=... npm test`), anything against the live Vercel database, and the app on a real phone (needs your Expo account and a development build).

## 7. Open decisions

| Decision | Where | Current choice |
|---|---|---|
| Session lifetimes | `app/lib/client-auth.ts` `SESSION_TTL_MS` | dashboard 30 days, phone 90 days, both extended by use |
| Push on every plan? | `app/services/push.server.ts` | yes, like email |
| App name on phones | `mobile/app.config.ts` | "Anomaly Tracker" |
| iOS bundle ID / Android package | `mobile/app.config.ts` (env `IOS_BUNDLE_ID`, `ANDROID_PACKAGE`) | placeholders `com.example.anomalytracker` |
| Dashboard web address | same app: `https://store-anomaly-tacker.vercel.app/dashboard` | a custom domain such as `app.` + your domain can come later |
| Rate limiting of `/api/v1/pair` | not in code (serverless) | 31^8 codes, 10 minutes, one use; add a Vercel Firewall rate-limit rule before launch |
| Staff identity on codes | see section 1 | any app user can issue codes |
| QR code for pairing | not built | typed code only, to avoid a new package |

## 8. Still to do or check

- Run the database test against a test PostgreSQL database.
- Expo push receipts (the second delivery check) are not read yet; only the immediate tickets are.
- The phone app is on Expo SDK 54 (versions checked). `npx expo install expo@latest && npx expo install --fix` moves it to the newest SDK if you want.
- The JetBrains Mono font is not bundled in the phone app yet (it uses Menlo / monospace).
