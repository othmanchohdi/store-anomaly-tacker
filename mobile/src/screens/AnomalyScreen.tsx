import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { AnomalyDetail, Api } from "../lib/api";
import { anomalyTone, formatChange, formatRate } from "../lib/format";
import { Badge, Card, Loading, Note, Screen, SectionTitle } from "../components";
import { mono, usePalette } from "../theme";

const RATE_KEYS = ["add_to_cart_rate", "reached_checkout_rate", "conversion_rate"];
const CHANNEL: Record<string, string> = { email: "Email", slack: "Slack", push: "Phone" };

export function AnomalyScreen({
  api,
  id,
  onBack,
  onError,
}: {
  api: Api;
  id: string;
  onBack: () => void;
  onError: (err: unknown) => string;
}) {
  const p = usePalette();
  const [data, setData] = useState<AnomalyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .anomaly(id)
      .then((d) => live && setData(d))
      .catch((err) => live && setError(onError(err)));
    return () => {
      live = false;
    };
  }, [api, id, onError]);

  const back = (
    <Pressable onPress={onBack} accessibilityRole="button" style={{ marginBottom: 12 }}>
      <Text style={{ color: p.teal, fontWeight: "600" }}>‹ Back</Text>
    </Pressable>
  );

  if (error) {
    return (
      <Screen title="Anomaly">
        {back}
        <Note text={error} tone="critical" />
      </Screen>
    );
  }
  if (!data) return <Loading />;
  const a = data.anomaly;
  const isRate = RATE_KEYS.includes(a.metricKey);
  const show = (v: number | null) => (v === null ? "—" : isRate ? formatRate(v) : String(Math.round(v * 100) / 100));
  const when = (iso: string) => new Date(iso).toLocaleString();

  return (
    <Screen title={a.title}>
      {back}
      <View style={{ flexDirection: "row", marginBottom: 8 }}>
        <Badge tone={anomalyTone(a)} text={a.status === "resolved" ? "Resolved" : a.label} />
      </View>
      <Text style={{ color: p.muted, marginBottom: 16 }}>
        Detected {when(a.detectedAt)} · Day measured {a.date}
        {a.resolvedAt ? ` · Resolved ${when(a.resolvedAt)}` : ""}
      </Text>
      <Card>
        {[
          ["Observed", show(a.observed)],
          ["Baseline (same weekday, 28 days)", show(a.baseline)],
          ["Change", a.change === null ? "—" : formatChange(a.change)],
        ].map(([label, value]) => (
          <View key={label} style={{ marginBottom: 10 }}>
            <Text style={{ color: p.muted, fontSize: 13 }}>{label}</Text>
            <Text style={[{ color: p.ink, fontSize: 20, fontWeight: "600" }, mono]}>{value}</Text>
          </View>
        ))}
      </Card>
      <SectionTitle text="Likely cause" />
      <Text style={{ color: p.ink, fontSize: 15, lineHeight: 21 }}>{a.likelyCause}</Text>
      <SectionTitle text="Check first" />
      <Text style={{ color: p.ink, fontSize: 15, lineHeight: 21 }}>{a.nextCheck}</Text>
      <SectionTitle text="Alerts sent" />
      {data.alerts.length === 0 ? (
        <Text style={{ color: p.muted }}>No alert was sent for this anomaly.</Text>
      ) : (
        data.alerts.map((d, i) => (
          <Text key={i} style={{ color: p.ink, marginBottom: 4 }}>
            {CHANNEL[d.channel] ?? d.channel}: {d.status === "sent" ? "sent" : d.status} · {when(d.sentAt)}
          </Text>
        ))
      )}
    </Screen>
  );
}
