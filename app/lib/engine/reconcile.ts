/**
 * Turns evaluations into anomaly changes: open, update, resolve, notify.
 * Pure so the cooldown and resolution rules are unit-tested.
 */
import type { Evaluation, Thresholds } from "./types";

export interface OpenAnomalyState {
  id: string;
  metricKey: string;
  okStreak: number;
  lastOkDate: string | null;
}

export interface ReconcileInput {
  evaluations: Evaluation[];
  open: OpenAnomalyState[];
  /** Last time an alert was sent for each metric key. */
  lastNotifiedAt: Record<string, Date | undefined>;
  now: Date;
  thresholds: Pick<Thresholds, "cooldownHours" | "resolveAfterOkDays">;
}

export interface ReconcileResult {
  create: { evaluation: Evaluation; notify: boolean }[];
  update: { id: string; evaluation: Evaluation }[];
  okProgress: { id: string; okStreak: number; lastOkDate: string }[];
  resolve: { id: string; date: string }[];
}

export function inCooldown(last: Date | undefined, now: Date, cooldownHours: number): boolean {
  if (!last) return false;
  return now.getTime() - last.getTime() < cooldownHours * 3600_000;
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const result: ReconcileResult = { create: [], update: [], okProgress: [], resolve: [] };
  const openByKey = new Map(input.open.map((a) => [a.metricKey, a]));
  const seen = new Set<string>();

  for (const ev of input.evaluations) {
    if (seen.has(ev.metricKey)) continue;
    seen.add(ev.metricKey);
    const open = openByKey.get(ev.metricKey);

    if (ev.status === "breach") {
      if (open) {
        // Same incident: refresh numbers, reset the recovery streak, no new email.
        result.update.push({ id: open.id, evaluation: ev });
      } else {
        const notify = !inCooldown(
          input.lastNotifiedAt[ev.metricKey],
          input.now,
          input.thresholds.cooldownHours,
        );
        result.create.push({ evaluation: ev, notify });
      }
    } else if (ev.status === "ok" && open) {
      if (open.lastOkDate === ev.date) continue; // count each day once
      const okStreak = open.okStreak + 1;
      if (okStreak >= input.thresholds.resolveAfterOkDays) {
        result.resolve.push({ id: open.id, date: ev.date });
      } else {
        result.okProgress.push({ id: open.id, okStreak, lastOkDate: ev.date });
      }
    }
    // skipped: leave everything as it is
  }
  return result;
}
