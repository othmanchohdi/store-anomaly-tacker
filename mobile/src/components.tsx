import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import type { AnomalyDTO, MetricTile } from "./lib/api";
import { TILE_WORD, anomalyTone, formatChange, formatRate, tileTone, timeAgo, type Tone } from "./lib/format";
import { mono, toneColors, usePalette } from "./theme";

export function Screen({
  title,
  subtitle,
  refreshing,
  onRefresh,
  children,
}: {
  title: string;
  subtitle?: string;
  refreshing?: boolean;
  onRefresh?: () => void;
  children: ReactNode;
}) {
  const p = usePalette();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: p.page }}
      contentContainerStyle={styles.screen}
      refreshControl={
        onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={p.teal} /> : undefined
      }
    >
      <Text accessibilityRole="header" style={[styles.h1, { color: p.ink }]}>
        {title}
      </Text>
      {subtitle ? <Text style={[styles.sub, { color: p.muted }]}>{subtitle}</Text> : null}
      {children}
    </ScrollView>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const p = usePalette();
  return <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }, style]}>{children}</View>;
}

export function Badge({ tone, text }: { tone: Tone; text: string }) {
  const p = usePalette();
  const c = toneColors(p, tone);
  return (
    <View style={[styles.badge, { borderColor: c.fg, backgroundColor: c.bg }]}>
      <Text style={[styles.badgeText, { color: c.fg }]}>{text}</Text>
    </View>
  );
}

export function Headline({ text, tone }: { text: string; tone: Tone }) {
  const p = usePalette();
  const c = toneColors(p, tone);
  return (
    <View
      accessibilityRole="summary"
      style={[styles.headline, { borderColor: tone === "neutral" ? p.border : c.fg, backgroundColor: tone === "neutral" ? p.card : c.bg }]}
    >
      <View style={[styles.dot, { backgroundColor: c.fg }]} />
      <Text style={[styles.headlineText, { color: p.ink }]}>{text}</Text>
    </View>
  );
}

export function Tile({ t }: { t: MetricTile }) {
  const p = usePalette();
  return (
    <Card style={{ marginBottom: 12 }}>
      <Text style={{ color: p.muted, fontSize: 13 }}>{t.label}</Text>
      <Text style={[styles.tileValue, mono, { color: p.ink }]}>{formatRate(t.observed)}</Text>
      <View style={{ flexDirection: "row" }}>
        <Badge tone={tileTone(t.status)} text={`${TILE_WORD[t.status] ?? t.status}${t.change !== null ? `: ${formatChange(t.change)}` : ""}`} />
      </View>
      <Text style={{ color: p.muted, fontSize: 13, marginTop: 8 }}>{t.note}</Text>
    </Card>
  );
}

export function AnomalyRow({ a, onPress }: { a: AnomalyDTO; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${a.title}. ${a.status === "resolved" ? "Resolved" : a.label}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, marginBottom: 12 })}
    >
      <Card>
        <View style={styles.rowHead}>
          <Text style={[styles.rowTitle, { color: p.ink }]} numberOfLines={2}>
            {a.title}
          </Text>
          <Badge tone={anomalyTone(a)} text={a.status === "resolved" ? "Resolved" : a.label} />
        </View>
        <Text style={{ color: p.ink, marginTop: 6 }} numberOfLines={3}>
          {a.likelyCause}
        </Text>
        <Text style={{ color: p.muted, marginTop: 6, fontSize: 13 }}>
          {a.status === "resolved" && a.resolvedAt ? `Resolved ${timeAgo(a.resolvedAt)}` : `Detected ${timeAgo(a.detectedAt)}`}
          {a.change !== null ? ` · ${formatChange(a.change)} vs. baseline` : ""}
        </Text>
      </Card>
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  variant = "primary",
  disabled,
  loading,
}: {
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  loading?: boolean;
}) {
  const p = usePalette();
  const bg = variant === "primary" ? p.ink : p.card;
  const fg = variant === "primary" ? p.card : variant === "danger" ? p.critical : p.ink;
  const border = variant === "danger" ? p.critical : variant === "primary" ? p.ink : p.border;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>}
    </Pressable>
  );
}

export function Note({ text, tone = "neutral" }: { text: string; tone?: Tone }) {
  const p = usePalette();
  const c = toneColors(p, tone);
  return (
    <View style={[styles.note, { borderColor: tone === "neutral" ? p.border : c.fg, backgroundColor: tone === "neutral" ? p.card : c.bg }]}>
      <Text style={{ color: p.ink }}>{text}</Text>
    </View>
  );
}

export function SectionTitle({ text }: { text: string }) {
  const p = usePalette();
  return (
    <Text accessibilityRole="header" style={[styles.h2, { color: p.ink }]}>
      {text}
    </Text>
  );
}

export function Loading() {
  const p = usePalette();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: p.page }}>
      <ActivityIndicator color={p.teal} size="large" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, paddingBottom: 40 },
  h1: { fontSize: 24, fontWeight: "700", marginBottom: 4 },
  h2: { fontSize: 16, fontWeight: "600", marginTop: 24, marginBottom: 12 },
  sub: { marginBottom: 16 },
  card: { borderWidth: 1, borderRadius: 10, padding: 16 },
  badge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, alignSelf: "flex-start" },
  badgeText: { fontSize: 12, fontWeight: "600" },
  headline: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 1, borderRadius: 10, padding: 16, marginBottom: 16 },
  headlineText: { fontWeight: "600", flex: 1 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  tileValue: { fontSize: 28, fontWeight: "600", marginVertical: 6 },
  rowHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  rowTitle: { fontWeight: "600", fontSize: 15, flex: 1 },
  button: { borderWidth: 1, borderRadius: 8, paddingVertical: 12, paddingHorizontal: 16, alignItems: "center", marginTop: 12 },
  buttonText: { fontWeight: "600", fontSize: 15 },
  note: { borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 12 },
});
