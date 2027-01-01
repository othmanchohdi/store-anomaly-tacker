import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { AnomalyDTO, Api } from "../lib/api";
import { AnomalyRow, Button, Loading, Note, Screen } from "../components";
import { usePalette } from "../theme";

type Filter = "open" | "resolved" | "all";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "resolved", label: "Resolved" },
  { key: "all", label: "All" },
];

export function AnomaliesScreen({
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
  const [filter, setFilter] = useState<Filter>("open");
  const [items, setItems] = useState<AnomalyDTO[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const page = await api.anomalies(filter);
      setItems(page.items);
      setCursor(page.nextCursor);
      setError(null);
    } catch (err) {
      setError(onError(err));
    } finally {
      setRefreshing(false);
    }
  }, [api, filter, onError]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  const more = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await api.anomalies(filter, cursor);
      setItems((prev) => [...(prev ?? []), ...page.items]);
      setCursor(page.nextCursor);
    } catch (err) {
      setError(onError(err));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <Screen title="Anomalies" subtitle="Each one names a likely cause and what to check first." refreshing={refreshing} onRefresh={load}>
      <View style={{ flexDirection: "row", gap: 8, marginBottom: 16 }} accessibilityRole="tablist">
        {FILTERS.map((f) => {
          const active = f.key === filter;
          return (
            <Pressable
              key={f.key}
              onPress={() => setFilter(f.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={{
                borderWidth: 1,
                borderRadius: 999,
                paddingHorizontal: 14,
                paddingVertical: 6,
                borderColor: active ? p.ink : p.border,
                backgroundColor: active ? p.ink : p.card,
              }}
            >
              <Text style={{ color: active ? p.card : p.ink, fontWeight: "500" }}>{f.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <Note text={error} tone="critical" /> : null}
      {items === null && !error ? <Loading /> : null}
      {items && items.length === 0 ? (
        <Text style={{ color: p.muted }}>
          {filter === "open" ? "No open anomalies. Checks are watching your store." : "Nothing to show here yet."}
        </Text>
      ) : null}
      {items?.map((a) => <AnomalyRow key={a.id} a={a} onPress={() => onOpen(a.id)} />)}
      {cursor ? <Button title="Load older" variant="secondary" onPress={more} loading={loadingMore} /> : null}
    </Screen>
  );
}
