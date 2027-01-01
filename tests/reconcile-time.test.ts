import { describe, expect, it } from "vitest";
import { inCooldown, reconcile } from "../app/lib/engine/reconcile";
import type { Evaluation } from "../app/lib/engine/types";
import {
  addDays,
  startOfLocalDayUtc,
  toLocalParts,
  tzOffsetMinutes,
  weekday,
  safeTimeZone,
} from "../app/lib/time";

const T = { cooldownHours: 24, resolveAfterOkDays: 2 };
const now = new Date("2027-01-20T12:00:00Z");
const breach = (metricKey: string, date = "2027-01-20"): Evaluation => ({
  metricKey,
  date,
  status: "breach",
  category: "storefront",
  severity: "critical",
});
const ok = (metricKey: string, date: string): Evaluation => ({ metricKey, date, status: "ok" });

describe("reconcile", () => {
  it("opens a new anomaly and notifies", () => {
    const r = reconcile({ evaluations: [breach("add_to_cart_rate")], open: [], lastNotifiedAt: {}, now, thresholds: T });
    expect(r.create).toHaveLength(1);
    expect(r.create[0].notify).toBe(true);
  });

  it("holds the email inside the 24-hour cooldown", () => {
    const r = reconcile({
      evaluations: [breach("add_to_cart_rate")],
      open: [],
      lastNotifiedAt: { add_to_cart_rate: new Date("2027-01-19T20:00:00Z") },
      now,
      thresholds: T,
    });
    expect(r.create[0].notify).toBe(false);
    expect(inCooldown(new Date("2027-01-19T11:59:00Z"), now, 24)).toBe(false);
  });

  it("updates an open anomaly instead of opening a second one", () => {
    const r = reconcile({
      evaluations: [breach("add_to_cart_rate")],
      open: [{ id: "a1", metricKey: "add_to_cart_rate", okStreak: 1, lastOkDate: "2027-01-19" }],
      lastNotifiedAt: {},
      now,
      thresholds: T,
    });
    expect(r.create).toHaveLength(0);
    expect(r.update[0].id).toBe("a1");
  });

  it("resolves after two OK days, counting each day once", () => {
    const open = [{ id: "a1", metricKey: "conversion_rate", okStreak: 0, lastOkDate: null }];
    const day1 = reconcile({ evaluations: [ok("conversion_rate", "2027-01-20")], open, lastNotifiedAt: {}, now, thresholds: T });
    expect(day1.okProgress).toEqual([{ id: "a1", okStreak: 1, lastOkDate: "2027-01-20" }]);
    const again = reconcile({
      evaluations: [ok("conversion_rate", "2027-01-20")],
      open: [{ ...open[0], okStreak: 1, lastOkDate: "2027-01-20" }],
      lastNotifiedAt: {},
      now,
      thresholds: T,
    });
    expect(again.okProgress).toHaveLength(0);
    expect(again.resolve).toHaveLength(0);
    const day2 = reconcile({
      evaluations: [ok("conversion_rate", "2027-01-21")],
      open: [{ ...open[0], okStreak: 1, lastOkDate: "2027-01-20" }],
      lastNotifiedAt: {},
      now,
      thresholds: T,
    });
    expect(day2.resolve).toEqual([{ id: "a1", date: "2027-01-21" }]);
  });

  it("ignores skipped evaluations", () => {
    const r = reconcile({
      evaluations: [{ metricKey: "conversion_rate", date: "2027-01-20", status: "skipped" }],
      open: [{ id: "a1", metricKey: "conversion_rate", okStreak: 1, lastOkDate: "2027-01-19" }],
      lastNotifiedAt: {},
      now,
      thresholds: T,
    });
    expect(r).toEqual({ create: [], update: [], okProgress: [], resolve: [] });
  });
});

describe("time helpers", () => {
  it("converts instants to the shop's local date and hour", () => {
    expect(toLocalParts(new Date("2027-01-20T23:30:00Z"), "Africa/Tunis")).toMatchObject({
      date: "2027-01-21",
      hour: 0,
    });
    expect(toLocalParts(new Date("2027-01-20T03:30:00Z"), "America/New_York")).toMatchObject({
      date: "2027-01-19",
      hour: 22,
    });
  });

  it("finds the start of a local day across daylight saving", () => {
    expect(startOfLocalDayUtc("2027-01-20", "America/New_York").toISOString()).toBe("2027-01-20T05:00:00.000Z");
    expect(startOfLocalDayUtc("2027-07-20", "America/New_York").toISOString()).toBe("2027-07-20T04:00:00.000Z");
    expect(startOfLocalDayUtc("2027-01-20", "Asia/Kolkata").toISOString()).toBe("2027-01-19T18:30:00.000Z");
    expect(tzOffsetMinutes(new Date("2027-01-20T00:00:00Z"), "Africa/Tunis")).toBe(60);
  });

  it("does calendar arithmetic", () => {
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(weekday("2027-01-20")).toBe(3);
    expect(safeTimeZone("Not/AZone")).toBe("UTC");
  });
});
