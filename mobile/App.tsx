import * as Notifications from "expo-notifications";
import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { ApiError, createApi, type PairResult } from "./src/lib/api";
import { anomalyIdFromNotification } from "./src/lib/format";
import { registerForPush } from "./src/notifications";
import { clearSession, getToken, saveSession } from "./src/storage";
import { Loading } from "./src/components";
import { AnomaliesScreen } from "./src/screens/AnomaliesScreen";
import { AnomalyScreen } from "./src/screens/AnomalyScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { PairScreen } from "./src/screens/PairScreen";
import { SettingsScreen } from "./src/screens/SettingsScreen";
import { usePalette } from "./src/theme";

type Phase = "loading" | "unpaired" | "paired";
type Tab = "home" | "anomalies" | "settings";

const API_URL = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "";

export default function App() {
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  );
}

function Root() {
  const p = usePalette();
  const [phase, setPhase] = useState<Phase>("loading");
  const [tab, setTab] = useState<Tab>("home");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const api = useMemo(() => createApi({ baseUrl: API_URL, getToken }), []);
  // Anomaly to open once paired, from the notification that launched the app ("list" = no single anomaly).
  const [pendingOpen, setPendingOpen] = useState<string | null>(null);

  useEffect(() => {
    getToken().then((t) => setPhase(t ? "paired" : "unpaired"));
  }, []);

  /** Turns an error into a message; an unpaired phone goes back to pairing. */
  const onError = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.isUnpaired) {
      clearSession().finally(() => setPhase("unpaired"));
      return err.message;
    }
    return err instanceof ApiError ? err.message : "Something went wrong. Pull down to try again.";
  }, []);

  // Tapping a notification opens that anomaly (also when it launched the app).
  useEffect(() => {
    const open = (data: unknown) => {
      const id = anomalyIdFromNotification(data);
      setTab("anomalies");
      if (id) setDetailId(id);
    };
    Notifications.getLastNotificationResponseAsync().then((r) => {
      if (r) setPendingOpen(anomalyIdFromNotification(r.notification.request.content.data) ?? "list");
    });
    const sub = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (phase !== "paired" || !pendingOpen) return;
    setTab("anomalies");
    if (pendingOpen !== "list") setDetailId(pendingOpen);
    setPendingOpen(null);
  }, [phase, pendingOpen]);

  // Fresh data when the app comes back to the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") setReloadKey((k) => k + 1);
    });
    return () => sub.remove();
  }, []);

  // Android back button closes the anomaly page.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (detailId) {
        setDetailId(null);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [detailId]);

  // Push tokens can change: keep the server's copy current once permission was given.
  useEffect(() => {
    if (phase !== "paired") return;
    (async () => {
      const perm = await Notifications.getPermissionsAsync();
      if (!perm.granted) return;
      const setup = await registerForPush();
      if (setup.ok) await api.updateMe({ pushToken: setup.token }).catch(() => undefined);
    })();
  }, [phase, api]);

  const onPaired = async (r: PairResult) => {
    await saveSession(r.token, r.shop);
    setPhase("paired");
    setTab("home");
    // Ask for notifications right after pairing, when the reason is clear.
    const setup = await registerForPush();
    if (setup.ok) await api.updateMe({ pushToken: setup.token, pushAlerts: true }).catch(() => undefined);
  };

  const onUnlinked = async () => {
    await clearSession();
    setDetailId(null);
    setPhase("unpaired");
  };

  if (phase === "loading") return <Loading />;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: p.page }} edges={["top", "bottom"]}>
      <StatusBar style="auto" />
      {phase === "unpaired" ? (
        <PairScreen api={api} onPaired={onPaired} />
      ) : (
        <>
          <View style={{ flex: 1 }}>
            {detailId ? (
              <AnomalyScreen api={api} id={detailId} onBack={() => setDetailId(null)} onError={onError} />
            ) : tab === "home" ? (
              <HomeScreen api={api} onOpen={setDetailId} onError={onError} reloadKey={reloadKey} />
            ) : tab === "anomalies" ? (
              <AnomaliesScreen api={api} onOpen={setDetailId} onError={onError} reloadKey={reloadKey} />
            ) : (
              <SettingsScreen api={api} onUnlinked={onUnlinked} onError={onError} />
            )}
          </View>
          <View style={[styles.tabs, { backgroundColor: p.card, borderTopColor: p.border }]} accessibilityRole="tablist">
            {(
              [
                ["home", "Overview"],
                ["anomalies", "Anomalies"],
                ["settings", "Settings"],
              ] as [Tab, string][]
            ).map(([key, label]) => {
              const active = tab === key && !detailId;
              return (
                <Pressable
                  key={key}
                  onPress={() => {
                    setDetailId(null);
                    setTab(key);
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  style={styles.tab}
                >
                  <Text style={{ color: active ? p.teal : p.muted, fontWeight: active ? "700" : "500" }}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, alignItems: "center", paddingVertical: 14 },
});
