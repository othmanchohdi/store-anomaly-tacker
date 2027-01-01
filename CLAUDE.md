# Store Anomaly Tracker: notes for Claude Code

**Start by reading [HANDOFF.md](HANDOFF.md).** It has the current status (what's built, what's live, what was and wasn't tested), what's left, and a step-by-step test plan.

Then, as needed:
- [SETUP.md](SETUP.md): environment variables, deploy, dev store install, commands.
- [OPEN-DECISIONS.md](OPEN-DECISIONS.md): open product decisions and API details still to verify (`TODO(open decision)`, `TODO(verify)` in code).
- [docs/PHASE-4-5.md](docs/PHASE-4-5.md) and [mobile/SETUP.md](mobile/SETUP.md): online dashboard, read API, phone app.

Rules that matter here:
- Every push to `main` deploys to Vercel Production and runs `prisma migrate deploy` against the production database. Keep migrations additive. Never force-push `main`; `git pull --rebase` before committing.
- Branch previews on Vercel have no database (DB variables are Production only), so they fail at migrate deploy. Test branches locally.
- Scope or webhook changes in `shopify.app.toml` also need `SCOPES` in Vercel, `npm run deploy`, and approval in the store.
- Phase 3 fixes stay off (`FIXES_ENABLED` unset) unless the owner says otherwise. Checkout is never changed by the app.
- Never commit `.env` files or secret values. Never change `ENCRYPTION_KEY` once stores have connected platforms.
- Polaris web components: set boolean props only when true (React 18 writes `false` as the string "false" on custom elements).

Checks before pushing: `npm test`, `npm run typecheck`, `npm run build`.
