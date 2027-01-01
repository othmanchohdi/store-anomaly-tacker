import * as Device from "expo-device";
import { useState } from "react";
import { Image, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { ApiError, type Api, type PairResult } from "../lib/api";
import { formatCodeInput, isCompleteCode } from "../lib/format";
import { Button, Card, Note } from "../components";
import { usePalette } from "../theme";

/** First screen: type the 8-character code from "Dashboard and phone" in Shopify admin. */
export function PairScreen({ api, onPaired }: { api: Api; onPaired: (r: PairResult) => Promise<void> }) {
  const p = usePalette();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const deviceName = Device.deviceName || Device.modelName || (Platform.OS === "ios" ? "iPhone" : "Android phone");
      const result = await api.pair(code, deviceName, Platform.OS);
      await onPaired(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: p.page }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={styles.wrap}>
        <Image source={require("../../assets/icon.png")} style={styles.logo} accessibilityIgnoresInvertColors />
        <Text accessibilityRole="header" style={[styles.h1, { color: p.ink }]}>
          Pair with your store
        </Text>
        <Text style={[styles.sub, { color: p.muted }]}>
          There is no password. Open Store Anomaly Tracker in Shopify admin, go to Dashboard and phone, choose Show a
          pairing code, and type it here.
        </Text>
        <Card>
          <Text style={{ color: p.muted, marginBottom: 8 }}>Pairing code</Text>
          <TextInput
            value={code}
            onChangeText={(t) => setCode(formatCodeInput(t))}
            placeholder="ABCD-EFGH"
            placeholderTextColor={p.border}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={9}
            returnKeyType="go"
            onSubmitEditing={() => isCompleteCode(code) && submit()}
            accessibilityLabel="Pairing code"
            style={[styles.input, { color: p.ink, borderColor: p.border, backgroundColor: p.page }]}
          />
          <Button title="Pair this phone" onPress={submit} disabled={!isCompleteCode(code)} loading={busy} />
        </Card>
        {error ? (
          <View style={{ marginTop: 16 }}>
            <Note text={error} tone="critical" />
          </View>
        ) : null}
        <Text style={[styles.foot, { color: p.muted }]}>
          Read-only: the app shows your store's health and alerts. It never changes your store, ads or pixels.
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, justifyContent: "center" },
  logo: { width: 64, height: 64, borderRadius: 14, marginBottom: 16 },
  h1: { fontSize: 26, fontWeight: "700", marginBottom: 8 },
  sub: { marginBottom: 24, fontSize: 15, lineHeight: 21 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontSize: 24,
    letterSpacing: 4,
    textAlign: "center",
    fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
  },
  foot: { marginTop: 24, fontSize: 13 },
});
