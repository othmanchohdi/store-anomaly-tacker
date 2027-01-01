/** Display helpers (plain TypeScript, unit-tested from the repo's test suite). */

export function formatRate(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

export function formatChange(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  const n = Math.round(v * 100);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
}

export function timeAgo(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "never";
  const mins = Math.round((now.getTime() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export type Tone = "critical" | "warning" | "ok" | "info" | "neutral";

export function anomalyTone(a: { status: string; category: string; severity: string }): Tone {
  if (a.status === "resolved") return "ok";
  if (a.category === "tracking") return "info";
  return a.severity === "critical" ? "critical" : "warning";
}

export function tileTone(status: string): Tone {
  return status === "critical" ? "critical" : status === "warning" ? "warning" : status === "healthy" ? "ok" : "neutral";
}

export const TILE_WORD: Record<string, string> = {
  critical: "Critical",
  warning: "Warning",
  healthy: "Healthy",
  waiting: "Waiting",
};

/** Insert the dash as the merchant types: "abcdefgh" → "ABCD-EFGH". */
export function formatCodeInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

export function isCompleteCode(code: string): boolean {
  return code.replace(/-/g, "").length === 8;
}

/** Anomaly id carried by a push notification, if any. */
export function anomalyIdFromNotification(data: unknown): string | null {
  const d = data as { type?: unknown; anomalyId?: unknown } | null | undefined;
  return d && d.type === "anomaly" && typeof d.anomalyId === "string" && d.anomalyId ? d.anomalyId : null;
}
