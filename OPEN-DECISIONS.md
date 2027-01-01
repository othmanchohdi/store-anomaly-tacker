# Open decisions and things to verify

Everything below is left as clear configuration or a `TODO` in the code. Search the code for `TODO(open decision)` and `TODO(verify)`.

## From the README and roadmap (not decided yet)

| Decision | Where it lives | Current placeholder |
|---|---|---|
| Final prices | `app/lib/plans.ts` (`priceUsd`) | Free $0, Starter $9, Growth $29, Agency $49 |
| Whether the trial requires a card | Shopify Billing always needs merchant approval; no card is collected by the app | 7-day trial, once per store |
| Discount tracker in Phase 1 or 2 | Not built | Phase 2 |
| SEO baseline length | Not built (Search Console is Phase 2) | — |
| Support email and response time | Not in the app yet (Support page not built) | — |
| ADA / WCAG claims | No compliance claim is made anywhere in the app | — |
| Activity-log revert design, Activity page | Not designed, not built (Phase 2 records theme and pixel changes only) | Phase 2 |
| Rollback history length | `app/lib/fixes/policy.ts` `ROLLBACK_WINDOW_DAYS` | 90 days (roadmap proposal); fix records and logs are kept until the store is deleted |
| AI: bring your own keys vs. app-held keys | App-held keys in env vars (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) | Phase 2 built with app-held keys |
| Beta target: 70% of alerts marked useful | No feedback button yet | Phase 2 candidate |

## Thresholds the roadmap leaves open

| Setting | File | Default used |
|---|---|---|
| What "orders hold steady" means | `app/lib/engine/thresholds.ts` `ordersSteadyBand` | ±15% |
| Sessions rise that counts as a traffic-mix change | `trafficShiftBand` | +20% |
| Orders vs. platform purchases band | `platformRatioMin` / `platformRatioMax` | 0.5 to 1.3, alert only when the ratio newly leaves the band |
| Baseline days required | `minBaselineDays` | 3 of the 4 same-weekday days |
| Minimum baseline count for platform rules | `minBaselineEvents` | 10 events |
| Organic search clicks drop (SEO alert) | `seoClicksDrop` | 30% (changeable in Settings) |
| Minimum organic clicks a day for the SEO alert | `seoMinBaselineClicks` | 20 clicks |
| Impressions band that counts as "still appearing in Google" | `SEO_IMPRESSIONS_STEADY_BAND` in `rules.ts` | ±15% |
| Whether Search Console counts toward the plan's connected accounts | `countConnectedAccounts` | Yes (Free 1, Starter 2, Growth 6) |
| Severity | `app/lib/engine/rules.ts` `severityFor` | Storefront and tracking = critical, traffic = warning (matches the artboards) |
| "Warning" on the Pixels cards | `app/routes/app.pixels.tsx` | 10% drop (display only) |

## Conflicts found

- **Data deletion after uninstall.** The README says data is deleted 30 days after uninstall. Shopify's mandatory `shop/redact` webhook arrives about 48 hours after uninstall and requires deletion, so the app deletes then. The 30-day purge stays as a fallback. The Store page text says data is deleted once Shopify confirms the removal.
- **Plan store counts.** The roadmap lists Growth with 3 stores and Agency with 10; the README and Pricing artboard say one store per install on every plan. The code follows one store per install.
- **Trial channel limit.** The roadmap's trial table says "Email only"; the Growth plan includes Slack. The code gives trials the chosen plan's channels, as the Pricing artboard says.

## Needs checking against live accounts (written from API documentation, not yet run live)

- Google Ads API version (`GOOGLE_ADS_API_VERSION`, default `v26`), the GAQL queries in `providers.server.ts` (conversions by `segments.conversion_action_category` on `customer`; `customer_client` listing through each accessible customer).
- Meta Graph API version (`META_GRAPH_VERSION`, default `v26.0`) and the pixel `stats` response shape (`parseMetaPixelStats`).
- Search Console: `dataState: final` lag on real properties (the rule uses the last final day, skipped when older than 7 days), and whether domain-property matching picks the right property for stores with several.
- GA4 `sessions` vs. app pixel sessions: the two count sessions differently (GA4 needs analytics consent and its tag; the pixel too), so the 50% rule only compares each with its own baseline.
- TikTok report metric names (`complete_payment`, `web_event_add_to_cart`, `initiate_checkout`).
- ShopifyQL backfill column names (optional feature, off by default).
- GA4 dates are in the GA4 property's time zone; the app assumes it matches the store's.

## Also unconfirmed in the README

- Webhook coverage for pages, themes and Flow; reliable actor names in the activity log (Phase 2 activity log).
- Meta and TikTok app review timelines.
- Search Console access for clients without a verified property: they can't connect (unverified properties are hidden); the Connections page then says the login has no accounts to read.

## Phase 2 (diagnosis) decisions taken in code

| Decision | Where | What the code does |
|---|---|---|
| Storefront test engine | `app/services/synthetic.server.ts` | Plain HTTP requests, no headless browser (Vercel functions can't run one comfortably). Catches 404, 5xx, sold out, cart API errors and checkout not reachable; misses JavaScript-only breaks. A browser service is the upgrade path. |
| Storefront test schedule | `syntheticIntervalHours` | Every 6 h on hourly plans, every 24 h on Free, plus right after a new alert |
| Diagnosis weights and confidence cut-offs | `app/lib/diagnosis/classify.ts` `DIAGNOSIS_WEIGHTS`, `SIGNAL_LIMITS` | Starting values to tune with beta stores |
| Seasonal periods | `app/lib/diagnosis/signals.ts` `SEASONAL_PERIODS` | Black Friday/Cyber Monday, Christmas/New Year, Valentine's Day; no per-store calendar yet |
| AI weekly limits | `app/lib/diagnosis/ai.ts` `AI_WEEKLY_LIMITS` | Growth 50, Agency 200 explanations a week; Free and Starter none. The roadmap's trial limit (3 a week) isn't applied because the app doesn't store trial state yet. |
| Default Claude model | `DEFAULT_CLAUDE_MODEL` | `claude-opus-5-6`, changeable with `AI_CLAUDE_MODEL`. A cheaper model lowers the cost per explanation; that's a pricing choice. |
| AI calls use plain HTTPS | `app/services/ai.server.ts` | The official `@anthropic-ai/sdk` and `openai` packages aren't installed; switch once they're added |
| Change history retention | `DIAGNOSIS_HISTORY_DAYS` | 30 days of storefront runs and change events for every plan (screens show the plan's window) |
| Staff names | `describeChange(..., withActor)` | Shown on the Diagnoses screen, left out of evidence text and never sent to the AI |

## Phase 2: needs checking against a live store

- Shopify's theme webhook payload fields (`role`, `updated_at`, `admin_graphql_api_id`) and the `themes(roles: [MAIN])` query with `read_themes`.
- Admin API `events` query coverage for app installs and updates (`ENABLE_EVENTS_API`).
- `init.customerPrivacy.marketingAllowed` in the web pixel sandbox.
- The storefront test against a real store: password page form, `/checkout` redirect shape, bot protection on `/cart/add.js`.
- Whether the storefront test's requests show up in Shopify's own analytics as sessions (its user agent is `StoreAnomalyTracker-StorefrontTest/1.0`).

## Phase 3 (fixes) decisions taken in code

| Decision | Where | What the code does |
|---|---|---|
| Which fixes exist | `app/lib/fixes/proposals.ts` | App pixel reconnect, test product status, theme rollback (republish the previous theme), plus manual steps for ad platforms and checkout |
| Theme code changes (diff review) | Not built | Needs the activity-log revert design (theme file snapshots) and probably Shopify's approval for theme file writes; theme fixes republish a whole previous theme instead |
| Ad-platform one-click fixes | Not built | Connections are read-only; write scopes need new platform reviews |
| Discount pause, accessibility fixes, alt text | Not built | Depend on the Phase 2 additions (discount tracker, accessibility checks) that aren't built yet |
| Automation without approval | Not built on purpose | Every write needs a staff approval; the roadmap's "automation for low-risk types" stays manual until proven in beta |
| Approver identity | `app/routes/app.fixes.tsx` | Shopify session token user id; the roadmap's "user with edit access" check isn't stricter than "has access to the app" |
| Write scopes | `shopify.app.toml` | `write_themes` and `write_products` are commented out so stores aren't asked for write access while fixes are off |

## Phase 3: needs checking against a live store

- `themePublish`, `theme(id:)`, `productUpdate(product:)`, `webPixel`, `webPixelDelete` on the 2026-10 Admin API.
- Whether `write_themes` needs Shopify's exemption for `themePublish` (it does for theme file writes).
- The theme preview link `?preview_theme_id=` on the store's primary domain.

## Phase 4 and 5 (online dashboard, phone app)

See [docs/PHASE-4-5.md](docs/PHASE-4-5.md), section 7: session lifetimes, push on every plan, the phone app's name and store identifiers, the dashboard's web address, rate limiting of pairing, staff identity on codes, and a QR code for pairing.
