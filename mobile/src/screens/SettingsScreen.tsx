import { useCallback, useEffect, useState } from "react";
import { Alert, Switch, Text, View } from "react-native";
import type { Api, Me } from "../lib/api";
import { registerForPush } from "../notifications";
import { Button, Card, Loading, Note, Screen, SectionTitle } from "../components";
import { usePalette } from "../theme";

export function SettingsScreen({
  api,
  onUnlinked,
  onError,
}: {
  api: Api;
  onUnlinked: () => Promise<void>;
  onError: (err: unknown) => string;
}) {
  const p = usePalette();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setMe(await api.me());
      setError(null);
    } catch (err) {
      setError(onError(err));
    }
  }, [api, onError]);

  useEffect(() => {
    load();
  }, [load]);

  const togglePush = async (on: boolean) => {
    setBusy(true);
    setPushNote(null);
    try {
      if (on) {
        const setup = await registerForPush();
        if (!setup.ok) {
          setPushNote(setup.message);
          return;
        }
        setMe(await api.updateMe({ pushToken: setup.token, pushAlerts: true }));
      } else {
        setMe(await api.updateMe({ pushAlerts: false }));
      }
    } catch (err) {
      setError(onError(err));
    } finally {
      setBusy(false);
    }
  };

  const unlink = () =>
    Alert.alert("Unlink this phone?", "It stops getting alerts. You can pair it again with a new code.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Unlink",
        style: "destructive",
        onPress: async () => {
          try {
            await api.unlink();
          } catch {
            // Already unlinked on the server: still clear it here.
          }
          await onUnlinked();
        },
      },
    ]);

  if (!me && !error) return <Loading />;
  const pushOn = !!me?.device.pushAlerts && !!me?.device.pushRegistered;

  return (
    <Screen title="Settings">
      {error ? <Note text={error} tone="critical" /> : null}
      {me ? (
        <>
          <Card>
            <Text style={{ color: p.muted, fontSize: 13 }}>Store</Text>
            <Text style={{ color: p.ink, fontWeight: "600", fontSize: 16 }}>{me.shop.name}</Text>
            <Text style={{ color: p.muted }}>{me.shop.domain}</Text>
          </Card>
          <SectionTitle text="Notifications" />
          <Card>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <Text style={{ color: p.ink, flex: 1 }}>Alert me when a new anomaly is found</Text>
              <Switch
                value={pushOn}
                onValueChange={togglePush}
                disabled={busy}
                trackColor={{ true: p.teal, false: p.border }}
                accessibilityLabel="Anomaly notifications"
              />
            </View>
            <Text style={{ color: p.muted, fontSize: 13, marginTop: 8 }}>
              At most one alert per metric every 24 hours, like email.
            </Text>
          </Card>
          {pushNote ? (
            <View style={{ marginTop: 12 }}>
              <Note text={pushNote} tone="warning" />
            </View>
          ) : null}
          <SectionTitle text="This phone" />
          <Card>
            <Text style={{ color: p.ink }}>{me.device.label ?? "Phone"}</Text>
            <Text style={{ color: p.muted, fontSize: 13 }}>
              Paired {new Date(me.device.pairedAt).toLocaleDateString()}. Stays paired while you open the app at least
              every 90 days.
            </Text>
          </Card>
          <Button title="Unlink this phone" variant="danger" onPress={unlink} />
        </>
      ) : null}
    </Screen>
  );
}
