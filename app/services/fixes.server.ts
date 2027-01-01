import type { Fix, Prisma } from "@prisma/client";
import prisma from "../db.server";
import type { DiagnosisInput, DiagnosisResult, EvidenceItem } from "../lib/diagnosis/types";
import { storefrontOrigin } from "../lib/diagnosis/synthetic";
import { decide, FIX_POLICY, fixesEnabled, staleReason } from "../lib/fixes/policy";
import { proposeFixes, type ProposalContext } from "../lib/fixes/proposals";
import { evaluateRecovery } from "../lib/fixes/recovery";
import type { FixAction, FixStatus, FixType } from "../lib/fixes/types";
import { evaluationsOf } from "../lib/summary";
import type { AdminGraphql } from "../shopify.server";
import { gql } from "./gql.server";
import { ensureWebPixel } from "./install.server";

const APP_ACTOR = "Anomaly Tracker";
const json = (v: unknown) => JSON.parse(JSON.stringify(v ?? null)) as Prisma.InputJsonValue;

async function log(fix: Pick<Fix, "id" | "shopId">, action: string, actor: string, detail?: unknown) {
  await prisma.fixLog.create({ data: { fixId: fix.id, shopId: fix.shopId, action, actor, detail: detail === undefined ? undefined : json(detail) } });
}

// ---------------------------------------------------------------------------
// Reading the store (no writes)
// ---------------------------------------------------------------------------

async function appPixelState(admin: AdminGraphql): Promise<{ connected: boolean; id: string | null; settings: unknown }> {
  try {
    const d: any = await gql(admin, `#graphql
    query AnomalyFixPixel { webPixel { id settings } }`);
    return { connected: !!d?.webPixel?.id, id: d?.webPixel?.id ?? null, settings: d?.webPixel?.settings ?? null };
  } catch (err) {
    // Shopify answers "not found" when no pixel exists.
    if (/not.?found|does not exist|No web pixel/i.test(String((err as Error).message))) return { connected: false, id: null, settings: null };
    throw err;
  }
}

async function liveTheme(admin: AdminGraphql): Promise<{ id: string; name: string } | null> {
  const d: any = await gql(admin, `#graphql
    query AnomalyFixLiveTheme { themes(first: 1, roles: [MAIN]) { nodes { id name } } }`);
  return d?.themes?.nodes?.[0] ?? null;
}

async function themeById(admin: AdminGraphql, id: string): Promise<{ id: string; name: string; role: string } | null> {
  const d: any = await gql(admin, `#graphql
    query AnomalyFixTheme($id: ID!) { theme(id: $id) { id name role } }`, { id });
  return d?.theme ?? null;
}

async function productByHandle(admin: AdminGraphql, handle: string) {
  const d: any = await gql(
    admin,
    `#graphql
    query AnomalyFixProduct($q: String!) { products(first: 1, query: $q) { nodes { id handle title status } } }`,
    { q: `handle:${handle}` },
  );
  return d?.products?.nodes?.[0] ?? null;
}

async function productStatus(admin: AdminGraphql, id: string): Promise<string | null> {
  const d: any = await gql(admin, `#graphql
    query AnomalyFixProductStatus($id: ID!) { product(id: $id) { status } }`, { id });
  return d?.product?.status ?? null;
}

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

/** Turn open diagnoses into fix suggestions. Reads the store; changes nothing. */
export async function proposeFixesForShop(shopId: string, admin: AdminGraphql): Promise<number> {
  const open = await prisma.anomaly.findMany({ where: { shopId, status: "open" }, include: { diagnosis: true } });
  if (!open.some((a) => a.diagnosis)) return 0;

  const pixel = await appPixelState(admin).catch(() => null);
  const live = await liveTheme(admin).catch(() => null);
  let created = 0;

  for (const a of open) {
    const dx = a.diagnosis;
    if (!dx) continue;
    const input = dx.inputs as unknown as DiagnosisInput;
    const failedStep = input?.synthetic?.failedStep ?? null;

    let previousTheme: ProposalContext["previousTheme"] = null;
    const publish = await prisma.changeEvent.findFirst({
      where: { shopId, kind: "theme_published", occurredAt: { lte: a.detectedAt, gte: new Date(a.detectedAt.getTime() - 74 * 3600_000) } },
      orderBy: { occurredAt: "desc" },
    });
    const prevId = (publish?.detail as { previousThemeId?: string } | null)?.previousThemeId;
    if (prevId && live) {
      const t = await themeById(admin, prevId).catch(() => null);
      if (t && t.role !== "MAIN") previousTheme = { id: t.id, name: t.name };
    }

    let testProduct: ProposalContext["testProduct"] = null;
    const handle = await prisma.syntheticRun
      .findFirst({ where: { shopId, failedStep: "product_page" }, orderBy: { startedAt: "desc" }, select: { productHandle: true } })
      .then((r) => r?.productHandle ?? null);
    if (failedStep === "product_page" && handle) testProduct = await productByHandle(admin, handle).catch(() => null);

    const proposals = proposeFixes(
      { rootCause: dx.rootCause as DiagnosisResult["rootCause"], evidence: dx.evidence as unknown as EvidenceItem[] },
      {
        anomalyId: a.id,
        metricKey: a.metricKey,
        liveTheme: live,
        previousTheme,
        appPixelConnected: pixel ? pixel.connected : null,
        testProduct,
        failedStep,
      },
    );
    for (const p of proposals) {
      const exists = await prisma.fix.findUnique({ where: { shopId_dedupeKey: { shopId, dedupeKey: p.dedupeKey } } });
      if (exists) continue; // never bring back a dismissed or finished suggestion
      const policy = FIX_POLICY[p.type];
      const fix = await prisma.fix.create({
        data: {
          shopId,
          anomalyId: a.id,
          type: p.type,
          risk: policy.risk,
          mode: policy.mode,
          title: p.title,
          description: p.description,
          target: json(p.target),
          proposed: json(p.proposed),
          expectedBefore: json(p.expectedBefore),
          steps: json(p.steps),
          metricKey: p.metricKey,
          dedupeKey: p.dedupeKey,
        },
      });
      await log(fix, "proposed", APP_ACTOR, { diagnosis: dx.rootCause, confidence: dx.confidence });
      created++;
    }
  }
  return created;
}

// ---------------------------------------------------------------------------
// Approvals, changes and rollbacks
// ---------------------------------------------------------------------------

export interface ActionContext {
  admin: AdminGraphql;
  actor: string;
  confirmed: boolean;
  grantedScopes: string | null | undefined;
  now?: Date;
}

export type ActionResult = { ok: true; message: string; previewUrl?: string } | { ok: false; message: string };

function numericId(gid: string): string {
  return gid.split("/").pop() ?? gid;
}

async function userErrors(res: any, key: string) {
  const ue = res?.[key]?.userErrors;
  if (ue?.length) throw new Error(ue.map((e: any) => e.message).join("; "));
}

async function publishTheme(admin: AdminGraphql, id: string) {
  const r: any = await gql(
    admin,
    `#graphql
    mutation AnomalyFixThemePublish($id: ID!) { themePublish(id: $id) { theme { id } userErrors { field message } } }`,
    { id },
  );
  await userErrors(r, "themePublish");
}

async function setProductStatus(admin: AdminGraphql, id: string, status: string) {
  const r: any = await gql(
    admin,
    `#graphql
    mutation AnomalyFixProductStatus($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id status } userErrors { field message } } }`,
    { product: { id, status } },
  );
  await userErrors(r, "productUpdate");
}

/**
 * The single entry point for any change. Checks the policy (flag, approval,
 * confirmation, scopes, checkout), then re-reads the store so a stale fix is
 * never applied, then writes, records the before-state and logs everything.
 */
export async function runFixAction(fixId: string, shopId: string, action: FixAction, ctx: ActionContext): Promise<ActionResult> {
  const fix = await prisma.fix.findFirst({ where: { id: fixId, shopId }, include: { shop: true } });
  if (!fix) return { ok: false, message: "That fix no longer exists." };
  const now = ctx.now ?? new Date();
  const target = fix.target as Record<string, any>;
  const proposed = fix.proposed as Record<string, any>;
  const verdict = decide({
    fix: { type: fix.type as FixType, status: fix.status as FixStatus, target, proposed, appliedAt: fix.appliedAt },
    action,
    enabled: fixesEnabled(process.env, fix.shop),
    confirmed: ctx.confirmed,
    grantedScopes: ctx.grantedScopes,
    now,
  });
  if (!verdict.ok) return { ok: false, message: verdict.reason };

  if (action === "dismiss" || action === "mark_done") {
    await prisma.fix.update({ where: { id: fix.id }, data: { status: verdict.next } });
    await log(fix, action === "dismiss" ? "dismissed" : "marked_done", ctx.actor);
    return { ok: true, message: action === "dismiss" ? "Suggestion dismissed." : "Marked as done." };
  }

  try {
    if (action === "rollback") return await rollback(fix, ctx, now);

    const expected = fix.expectedBefore as Record<string, unknown>;
    switch (fix.type as FixType) {
      case "app_pixel_reconnect": {
        const cur = await appPixelState(ctx.admin);
        const stale = staleReason(expected, { connected: cur.connected });
        if (stale) return await markStale(fix, ctx, stale);
        const id = await ensureWebPixel(ctx.admin, fix.shop);
        const after = await appPixelState(ctx.admin);
        return await applied(fix, ctx, now, {
          before: cur,
          after,
          rollback: cur.connected ? { kind: "pixel_settings", id: cur.id, settings: cur.settings } : { kind: "pixel_delete", id },
          message: "The app pixel is connected again.",
        });
      }
      case "product_status_restore": {
        const status = await productStatus(ctx.admin, target.productId);
        const stale = staleReason(expected, { status });
        if (stale) return await markStale(fix, ctx, stale);
        await setProductStatus(ctx.admin, target.productId, proposed.status);
        return await applied(fix, ctx, now, {
          before: { status },
          after: { status: proposed.status },
          rollback: { kind: "product_status", productId: target.productId, status },
          message: `"${target.title}" is Active again.`,
        });
      }
      case "theme_rollback": {
        const live = await liveTheme(ctx.admin);
        const stale = staleReason(expected, { liveThemeId: live?.id ?? null });
        if (stale) return await markStale(fix, ctx, stale);
        if (action === "approve_preview") {
          const origin = storefrontOrigin(fix.shop.storefrontDomain || fix.shop.domain);
          const previewUrl = `${origin}/?preview_theme_id=${numericId(target.themeId)}`;
          await prisma.fix.update({
            where: { id: fix.id },
            data: { status: "preview_ready", previewUrl, approvedBy: ctx.actor, approvedAt: now, error: null },
          });
          await log(fix, "preview_created", ctx.actor, { previewUrl, themeId: target.themeId });
          return { ok: true, message: "Preview ready. Nothing is live yet.", previewUrl };
        }
        await publishTheme(ctx.admin, target.themeId);
        return await applied(fix, ctx, now, {
          before: { liveThemeId: live?.id, liveThemeName: live?.name },
          after: { liveThemeId: target.themeId },
          rollback: { kind: "theme_publish", themeId: live?.id },
          message: `"${target.themeName}" is live again. The other theme is kept, so you can roll back.`,
        });
      }
      default:
        return { ok: false, message: "This fix is not applied by the app." };
    }
  } catch (err) {
    const msg = String((err as Error)?.message ?? err).slice(0, 500);
    await prisma.fix.update({ where: { id: fix.id }, data: { status: "failed", error: msg } });
    await log(fix, "failed", ctx.actor, { action, error: msg });
    return { ok: false, message: `The change did not go through: ${msg}` };
  }
}

async function markStale(fix: Fix, ctx: ActionContext, reason: string): Promise<ActionResult> {
  await log(fix, "failed", ctx.actor, { reason, stale: true });
  await prisma.fix.update({ where: { id: fix.id }, data: { error: reason } });
  return { ok: false, message: reason };
}

async function applied(
  fix: Fix,
  ctx: ActionContext,
  now: Date,
  r: { before: unknown; after: unknown; rollback: unknown; message: string },
): Promise<ActionResult> {
  await prisma.fix.update({
    where: { id: fix.id },
    data: {
      status: "applied",
      before: json(r.before),
      after: json(r.after),
      rollback: json(r.rollback),
      approvedBy: fix.approvedBy ?? ctx.actor,
      approvedAt: fix.approvedAt ?? now,
      appliedAt: now,
      error: null,
      recoveryStatus: "pending",
      recoveryNote: "Waiting for new data after the fix.",
    },
  });
  await log(fix, "approved", ctx.actor);
  await log(fix, "applied", ctx.actor, { before: r.before, after: r.after });
  return { ok: true, message: r.message };
}

async function rollback(fix: Fix, ctx: ActionContext, now: Date): Promise<ActionResult> {
  const spec = fix.rollback as Record<string, any> | null;
  if (!spec) return { ok: false, message: "No rollback was recorded for this fix." };
  const after = (fix.after ?? {}) as Record<string, unknown>;
  switch (spec.kind) {
    case "pixel_delete": {
      const r: any = await gql(
        ctx.admin,
        `#graphql
    mutation AnomalyFixPixelDelete($id: ID!) { webPixelDelete(id: $id) { deletedWebPixelId userErrors { field message } } }`,
        { id: spec.id },
      );
      await userErrors(r, "webPixelDelete");
      await prisma.shop.update({ where: { id: fix.shopId }, data: { webPixelId: null } });
      break;
    }
    case "pixel_settings": {
      const r: any = await gql(
        ctx.admin,
        `#graphql
    mutation AnomalyFixPixelRestore($id: ID!, $webPixel: WebPixelInput!) { webPixelUpdate(id: $id, webPixel: $webPixel) { userErrors { field message } } }`,
        { id: spec.id, webPixel: { settings: typeof spec.settings === "string" ? JSON.parse(spec.settings) : spec.settings } },
      );
      await userErrors(r, "webPixelUpdate");
      break;
    }
    case "product_status": {
      const status = await productStatus(ctx.admin, spec.productId);
      const stale = staleReason({ status: after.status }, { status });
      if (stale) return await markStale(fix, ctx, stale);
      await setProductStatus(ctx.admin, spec.productId, spec.status);
      break;
    }
    case "theme_publish": {
      const live = await liveTheme(ctx.admin);
      const stale = staleReason({ liveThemeId: after.liveThemeId }, { liveThemeId: live?.id ?? null });
      if (stale) return await markStale(fix, ctx, stale);
      await publishTheme(ctx.admin, spec.themeId);
      break;
    }
    default:
      return { ok: false, message: "This fix has no rollback." };
  }
  await prisma.fix.update({ where: { id: fix.id }, data: { status: "rolled_back", rolledBackAt: now } });
  // A rollback is a new log entry; history is never edited.
  await log(fix, "rolled_back", ctx.actor, { restored: fix.before });
  return { ok: true, message: "Rolled back. The store is as it was before the fix." };
}

// ---------------------------------------------------------------------------
// Recovery after a fix
// ---------------------------------------------------------------------------

export async function checkRecoveries(shopId: string, now = new Date()): Promise<number> {
  const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { lastCheckSummary: true } });
  const evals = evaluationsOf(shop.lastCheckSummary);
  const fixes = await prisma.fix.findMany({
    where: { shopId, status: "applied", OR: [{ recoveryStatus: "pending" }, { recoveryStatus: null }] },
    include: { anomaly: true },
  });
  let changed = 0;
  for (const f of fixes) {
    if (!f.appliedAt) continue;
    const latest = evals.find((e) => e.metricKey === f.metricKey) ?? null;
    const r = evaluateRecovery({
      appliedAt: f.appliedAt,
      now,
      anomaly: f.anomaly ? { status: f.anomaly.status, resolvedAt: f.anomaly.resolvedAt } : null,
      latest: latest ? { status: latest.status, change: latest.change ?? null } : null,
    });
    if (r.status !== f.recoveryStatus || r.note !== f.recoveryNote) {
      await prisma.fix.update({ where: { id: f.id }, data: { recoveryStatus: r.status, recoveryNote: r.note, recoveryCheckedAt: now } });
      if (r.status !== f.recoveryStatus) {
        await log(f, "recovery_checked", APP_ACTOR, r);
        changed++;
      }
    }
  }
  return changed;
}
