import { useCallback, useEffect, useState } from "react";
import { Text } from "react-native";
import type { Api, Overview } from "../lib/api";
import { timeAgo } from "../lib/format";
import { AnomalyRow, Headline, Loading, Note, Screen, SectionTitle, Tile } from "../components";
import { usePalette } from "../theme";

export function HomeScreen({
  api,
  onOpen,
  onError,
  reloadKey,
}: {
  api: Api;
  onOpen: (id: string) => void;
  onError: (err: unknown) => string;
  reloadKey: number;
}) {
  const p = usePalette();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setData(await api.overview());
      setError(null);
    } catch (err) {
      setError(onError(err));
    } finally {
      setRefreshing(false);
    }
  }, [api, onError]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  if (!data && !error) return <Loading />;
  const tone = !data?.shop.lastCheckAt ? "neutral" : data.counts.openCritical ? "critical" : data.counts.open ? "warning" : "ok";

  return (
    <Screen
      title={data?.shop.name ?? "Overview"}
      subtitle={data ? `Last check ${timeAgo(data.shop.lastCheckAt)} · ${data.shop.plan} plan` : undefined}
      refreshing={refreshing}
      onRefresh={load}
    >
      {error ? <Note text={error} tone="critical" /> : null}
      {data ? (
        <>
          <Headline text={data.headline} tone={tone} />
          {!data.shop.pixelConnected ? (
            <Note text="The app pixel is not connected, so funnel checks are paused. Connect it from the app in Shopify admin." tone="warning" />
          ) : null}
          {data.tiles.map((t) => (
            <Tile key={t.key} t={t} />
          ))}
          <SectionTitle text="Open anomalies" />
          {data.open.length === 0 ? (
            <Text style={{ color: p.muted }}>No open anomalies. Checks are watching your store.</Text>
          ) : (
            data.open.map((a) => <AnomalyRow key={a.id} a={a} onPress={() => onOpen(a.id)} />)
          )}
          {data.counts.open > data.open.length ? (
            <Text style={{ color: p.muted }}>{data.counts.open - data.open.length} more in the Anomalies tab.</Text>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
