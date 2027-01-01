/**
 * Shared pieces for the embedded screens. Built on Polaris web components
 * (s-*), which Shopify loads in the admin, so the app looks and behaves like
 * Shopify admin (README: backend uses Polaris, not the brand teal).
 *
 * Layout rules used across screens:
 * - Cards are top-level <s-section> elements, so they get admin card styling.
 * - Grids collapse to one column in narrow containers (mobile admin, split view).
 * - Numbers use tabular figures so columns line up.
 */
import type { ReactNode } from "react";

export type Tone = "critical" | "warning" | "success" | "info" | "neutral";
export type IconType = NonNullable<JSX.IntrinsicElements["s-icon"]["type"]>;

export function formatRate(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

export function formatChange(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  const n = Math.round(v * 100);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
}

export function formatCount(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return new Intl.NumberFormat("en-US").format(v);
}

/** "2027-01-21" -> "Jan 21". Dates are store-local calendar days, so no time zone shift. */
export function formatDay(date: string | null | undefined): string {
  if (!date) return "—";
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function timeAgo(iso: string | null | undefined, nowIso: string): string {
  if (!iso) return "never";
  const mins = Math.round((new Date(nowIso).getTime() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

export function anomalyTone(category: string, severity: string): Tone {
  if (category === "tracking") return "info";
  return severity === "critical" ? "critical" : "warning";
}

export function anomalyLabel(category: string, severity: string): string {
  if (category === "tracking") return "Tracking";
  return severity === "critical" ? "Critical" : "Warning";
}

function anomalyIcon(category: string, severity: string, resolved: boolean): IconType {
  if (resolved) return "check-circle";
  if (category === "tracking") return "chart-line";
  return severity === "critical" ? "alert-octagon" : "alert-triangle";
}

export function StatusBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <s-badge tone={tone}>{children}</s-badge>;
}

type Gap = "base" | "small" | "small-100" | "small-200" | "small-300" | "large" | "large-100";

/**
 * A grid that shows `wide` columns when its container is wider than `breakpoint`
 * pixels and `narrow` columns otherwise. Column lists are written without commas
 * (e.g. "1fr 1fr 1fr") because commas separate the responsive values.
 */
export function ResponsiveGrid({
  wide,
  narrow = "1fr",
  breakpoint = 640,
  gap = "base",
  alignItems,
  children,
}: {
  wide: string;
  narrow?: string;
  breakpoint?: number;
  gap?: Gap;
  alignItems?: "start" | "center" | "stretch";
  children: ReactNode;
}) {
  return (
    <s-query-container>
      <s-grid
        gridTemplateColumns={`@container (inline-size > ${breakpoint}px) ${wide}, ${narrow}`}
        gap={gap}
        {...(alignItems ? { alignItems } : {})}
      >
        {children}
      </s-grid>
    </s-query-container>
  );
}

/** Heading above a group of cards that are not inside one card. */
export function GroupHeading({ title, description }: { title: string; description?: string }) {
  return (
    <s-box paddingBlockStart="small-200">
      <s-stack direction="block" gap="small-300">
        <s-heading fontSize="large">{title}</s-heading>
        {description ? <s-text color="subdued">{description}</s-text> : null}
      </s-stack>
    </s-box>
  );
}

export interface MetricCardProps {
  label: string;
  value: string;
  status: "critical" | "warning" | "healthy" | "waiting";
  change?: number | null;
  note?: string;
  icon?: IconType;
}

const STATUS_TONE: Record<MetricCardProps["status"], Tone> = {
  critical: "critical",
  warning: "warning",
  healthy: "success",
  waiting: "neutral",
};
const STATUS_WORD: Record<MetricCardProps["status"], string> = {
  critical: "Critical",
  warning: "Warning",
  healthy: "Healthy",
  waiting: "Waiting",
};

export function MetricCard({ label, value, status, change, note, icon }: MetricCardProps) {
  const hasChange = change !== undefined && change !== null && Number.isFinite(change);
  const changeTone: Tone = status === "critical" ? "critical" : status === "warning" ? "warning" : "neutral";
  return (
    <s-section accessibilityLabel={label}>
      <s-stack direction="block" gap="small-200">
        <s-grid gridTemplateColumns="1fr auto" gap="small-200" alignItems="center">
          <s-stack direction="inline" gap="small-200" alignItems="center">
            {icon ? <s-icon type={icon} color="subdued" size="small" /> : null}
            <s-text color="subdued">{label}</s-text>
          </s-stack>
          <s-badge tone={STATUS_TONE[status]}>{STATUS_WORD[status]}</s-badge>
        </s-grid>
        <s-heading fontSize="large-300" accessibilityRole="none">
          {value}
        </s-heading>
        {hasChange ? (
          <s-stack direction="inline" gap="small-300" alignItems="center">
            <s-icon type={(change as number) < 0 ? "arrow-down" : "arrow-up"} tone={changeTone} size="small" />
            <s-text tone={changeTone} fontVariantNumeric="tabular-nums" type="strong">
              {formatChange(change)}
            </s-text>
            <s-text color="subdued">vs. baseline</s-text>
          </s-stack>
        ) : null}
        {note ? (
          <s-text color="subdued" fontSize="small">
            {note}
          </s-text>
        ) : null}
      </s-stack>
    </s-section>
  );
}

export interface AnomalyView {
  id: string;
  title: string;
  severity: string;
  category: string;
  status: string;
  likelyCause: string;
  nextCheck: string;
  when: string;
}

/** One anomaly as a row inside a card. Rows are separated with <s-divider>. */
export function AnomalyRow({ a }: { a: AnomalyView }) {
  const resolved = a.status === "resolved";
  const tone: Tone = resolved ? "success" : anomalyTone(a.category, a.severity);
  return (
    <s-grid gridTemplateColumns="auto 1fr" gap="base" alignItems="start">
      <s-box paddingBlockStart="small-500">
        <s-icon type={anomalyIcon(a.category, a.severity, resolved)} tone={tone} />
      </s-box>
      <s-stack direction="block" gap="small-200">
        <s-grid gridTemplateColumns="1fr auto" gap="small-200" alignItems="start">
          <s-text type="strong">{a.title}</s-text>
          <s-badge tone={tone}>{resolved ? "Resolved" : anomalyLabel(a.category, a.severity)}</s-badge>
        </s-grid>
        <s-paragraph color="subdued">{a.likelyCause}</s-paragraph>
        {resolved ? (
          a.nextCheck ? (
            <s-paragraph color="subdued">{a.nextCheck}</s-paragraph>
          ) : null
        ) : (
          <s-grid gridTemplateColumns="auto 1fr" gap="small-200" alignItems="start">
            <s-icon type="lightbulb" tone="info" size="small" />
            <s-text tone="info">{a.nextCheck}</s-text>
          </s-grid>
        )}
        <s-stack direction="inline" gap="small-300" alignItems="center">
          <s-icon type="clock" color="subdued" size="small" />
          <s-text color="subdued" fontSize="small">
            {a.when}
          </s-text>
        </s-stack>
      </s-stack>
    </s-grid>
  );
}

export function AnomalyList({ items }: { items: AnomalyView[] }) {
  return (
    <s-stack direction="block" gap="base">
      {items.map((a, i) => (
        <s-stack key={a.id} direction="block" gap="base">
          {i > 0 ? <s-divider /> : null}
          <AnomalyRow a={a} />
        </s-stack>
      ))}
    </s-stack>
  );
}

/** Kept for any screen that shows one anomaly on its own card. */
export function AnomalyCard({ a }: { a: AnomalyView }) {
  return (
    <s-section>
      <AnomalyRow a={a} />
    </s-section>
  );
}

/** Centered empty state inside a card, with an icon instead of an illustration. */
export function EmptyBlock({
  icon,
  tone,
  heading,
  children,
  action,
}: {
  icon: IconType;
  tone?: Tone;
  heading: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <s-box paddingBlock="large-100" paddingInline="base">
      <s-stack direction="block" gap="small-200" alignItems="center">
        <s-icon type={icon} {...(tone ? { tone } : { color: "subdued" as const })} />
        <s-text type="strong">{heading}</s-text>
        {children ? <s-paragraph color="subdued">{children}</s-paragraph> : null}
        {action ? <s-box paddingBlockStart="small-200">{action}</s-box> : null}
      </s-stack>
    </s-box>
  );
}

export function KeyValue({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <s-stack direction="block" gap="small-300">
      <s-text color="subdued">{label}</s-text>
      <s-text type="strong">{value}</s-text>
      {hint ? (
        <s-text color="subdued" fontSize="small">
          {hint}
        </s-text>
      ) : null}
    </s-stack>
  );
}

/** Label on the left, value on the right; a definition list inside a card. */
export function DetailRows({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <s-stack direction="block" gap="small">
      {rows.map((r, i) => (
        <s-stack key={r.label} direction="block" gap="small">
          {i > 0 ? <s-divider /> : null}
          <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="center">
            <s-text color="subdued">{r.label}</s-text>
            <s-text>{r.value}</s-text>
          </s-grid>
        </s-stack>
      ))}
    </s-stack>
  );
}

/**
 * Settings-style annotated layout: title and description on the left,
 * the card on the right. Stacks on narrow screens.
 */
export function AnnotatedSection({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <ResponsiveGrid wide="1fr 2fr" breakpoint={720} gap="large">
      <s-box paddingBlockStart="small-200">
        <s-stack direction="block" gap="small-200">
          <s-heading>{title}</s-heading>
          <s-text color="subdued">{description}</s-text>
        </s-stack>
      </s-box>
      <s-section accessibilityLabel={title}>{children}</s-section>
    </ResponsiveGrid>
  );
}

/** A feature line with a check (included) or a dash (not included). */
export function FeatureLine({ children, included = true }: { children: ReactNode; included?: boolean }) {
  return (
    <s-grid gridTemplateColumns="auto 1fr" gap="small-200" alignItems="start">
      <s-icon type={included ? "check" : "minus"} tone={included ? "success" : "neutral"} size="small" />
      <s-text color={included ? "base" : "subdued"}>{children}</s-text>
    </s-grid>
  );
}

/** A status line with a leading icon: "✓ Connected · Last sync 2 h ago". */
export function IconLine({ icon, tone, children }: { icon: IconType; tone?: Tone; children: ReactNode }) {
  return (
    <s-grid gridTemplateColumns="auto 1fr" gap="small-200" alignItems="center">
      <s-icon type={icon} size="small" {...(tone ? { tone } : { color: "subdued" as const })} />
      <s-text color="subdued">{children}</s-text>
    </s-grid>
  );
}
