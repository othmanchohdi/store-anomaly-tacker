/**
 * Change history around an anomaly: theme publishes and edits, app installs
 * and updates, pixel changes. Pure helpers over stored ChangeEvent rows.
 */
import type { ChangeEventView, ChangeKind } from "./types";

export const CHANGE_LABELS: Record<ChangeKind, string> = {
  theme_published: "Theme published",
  theme_updated: "Theme edited",
  app_installed: "App installed",
  app_uninstalled: "App removed",
  app_updated: "App updated",
  pixel_connected: "Pixel connected",
  pixel_disconnected: "Pixel disconnected",
  other: "Store change",
};

/** Hours before the anomaly's detection that count as "the window before the drop". */
export const CHANGE_WINDOW_HOURS = 72;

/**
 * Events inside the window before a detection time (plus a small grace after,
 * because an hourly check detects a drop up to an hour after it started).
 * Newest first.
 */
export function changesInWindow(
  events: ChangeEventView[],
  detectedAtIso: string,
  windowHours = CHANGE_WINDOW_HOURS,
  graceMinutes = 60,
): ChangeEventView[] {
  const end = new Date(detectedAtIso).getTime() + graceMinutes * 60_000;
  const start = end - graceMinutes * 60_000 - windowHours * 3600_000;
  return events
    .filter((e) => {
      const t = new Date(e.occurredAt).getTime();
      return Number.isFinite(t) && t >= start && t <= end;
    })
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}

export function hoursBefore(eventIso: string, detectedAtIso: string): number {
  return Math.max(0, Math.round((new Date(detectedAtIso).getTime() - new Date(eventIso).getTime()) / 3600_000));
}

export function describeChange(e: ChangeEventView, detectedAtIso: string, withActor = true): string {
  const h = hoursBefore(e.occurredAt, detectedAtIso);
  const when = h === 0 ? "within the hour before the alert" : `${h} hour${h === 1 ? "" : "s"} before the alert`;
  const what = e.subject ? `${CHANGE_LABELS[e.kind]}: ${e.subject}` : CHANGE_LABELS[e.kind];
  const who = withActor && e.actor ? ` by ${e.actor}` : "";
  return `${what}${who}, ${when}.`;
}

/**
 * Theme poll: compare the live theme now with the last one we saw. Returns
 * the change to record, if any. updatedAt moves on every theme edit.
 */
export function themeChangeFromPoll(
  previous: { id: string | null; updatedAt: string | null },
  current: { id: string; name: string; updatedAt: string },
): { kind: "theme_published" | "theme_updated"; subject: string; occurredAt: string } | null {
  if (!previous.id) return null; // first poll: nothing to compare with
  if (previous.id !== current.id) return { kind: "theme_published", subject: current.name, occurredAt: current.updatedAt };
  if (previous.updatedAt && current.updatedAt > previous.updatedAt) {
    return { kind: "theme_updated", subject: current.name, occurredAt: current.updatedAt };
  }
  return null;
}
