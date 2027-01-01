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
| Activity-log revert design, Activity page | Not designed, not built | Phase 2 |
| Rollback history length | Phase 3 | — |
| AI: bring your own keys vs. app-held keys | Settings stores Claude or ChatGPT only | Phase 2 |
| Beta target: 70% of alerts marked useful | No feedback button yet | Phase 2 candidate |

## Thresholds the roadmap leaves open

| Setting | File | Default used |
|---|---|---|
| What "orders hold steady" means | `app/lib/engine/thresholds.ts` `ordersSteadyBand` | ±15% |
| Sessions rise that counts as a traffic-mix change | `trafficShiftBand` | +20% |
| Orders vs. platform purchases band | `platformRatioMin` / `platformRatioMax` | 0.5 to 1.3, alert only when the ratio newly leaves the band |
| Baseline days required | `minBaselineDays` | 3 of the 4 same-weekday days |
| Minimum baseline count for platform rules | `minBaselineEvents` | 10 events |
| Severity | `app/lib/engine/rules.ts` `severityFor` | Storefront and tracking = critical, traffic = warning (matches the artboards) |
| "Warning" on the Pixels cards | `app/routes/app.pixels.tsx` | 10% drop (display only) |

## Conflicts found

- **Data deletion after uninstall.** The README says data is deleted 30 days after uninstall. Shopify's mandatory `shop/redact` webhook arrives about 48 hours after uninstall and requires deletion, so the app deletes then. The 30-day purge stays as a fallback. The Store page text says data is deleted once Shopify confirms the removal.
- **Plan store counts.** The roadmap lists Growth with 3 stores and Agency with 10; the README and Pricing artboard say one store per install on every plan. The code follows one store per install.
- **Trial channel limit.** The roadmap's trial table says "Email only"; the Growth plan includes Slack. The code gives trials the chosen plan's channels, as the Pricing artboard says.

## Needs checking against live accounts (written from API documentation, not yet run live)

- Google Ads API version (`GOOGLE_ADS_API_VERSION`, default `v22`) and the GAQL query in `providers.server.ts`.
- Meta Graph API version (`META_GRAPH_VERSION`, default `v23.0`) and the pixel `stats` response shape (`parseMetaPixelStats`).
- TikTok report metric names (`complete_payment`, `web_event_add_to_cart`, `initiate_checkout`).
- ShopifyQL backfill column names (optional feature, off by default).
- GA4 dates are in the GA4 property's time zone; the app assumes it matches the store's.

## Also unconfirmed in the README

- Webhook coverage for pages, themes and Flow; reliable actor names in the activity log (Phase 2 activity log).
- Meta and TikTok app review timelines.
- Search Console access for clients without a verified property (Phase 2).

## Phase 4 and 5 (online dashboard, phone app)

See [docs/PHASE-4-5.md](docs/PHASE-4-5.md), section 7: session lifetimes, push on every plan, the phone app's name and store identifiers, the dashboard's web address, rate limiting of pairing, staff identity on codes, and a QR code for pairing.
