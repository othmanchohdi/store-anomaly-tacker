import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

/** Same id as ANDROID_CHANNEL_ID on the server (app/lib/push-message.ts). */
const CHANNEL_ID = "alerts";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export type PushSetup =
  | { ok: true; token: string }
  | { ok: false; reason: "simulator" | "denied" | "no_project" | "error"; message: string };

/**
 * Asks for permission and returns this phone's Expo push token.
 * Needs a development or store build (not Expo Go) and an EAS project id.
 */
export async function registerForPush(): Promise<PushSetup> {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: "Anomaly alerts",
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: "#0E7C7B",
    });
  }
  if (!Device.isDevice) {
    return { ok: false, reason: "simulator", message: "Notifications need a real phone." };
  }
  const existing = await Notifications.getPermissionsAsync();
  let granted = existing.granted;
  if (!granted && existing.canAskAgain) granted = (await Notifications.requestPermissionsAsync()).granted;
  if (!granted) {
    return {
      ok: false,
      reason: "denied",
      message: "Notifications are off for Anomaly Tracker. Turn them on in your phone's settings.",
    };
  }
  const projectId =
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
    Constants.easConfig?.projectId;
  if (!projectId) {
    return { ok: false, reason: "no_project", message: "This build has no EAS project id (see mobile/SETUP.md)." };
  }
  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    return { ok: true, token: data };
  } catch (err) {
    return { ok: false, reason: "error", message: String((err as Error)?.message ?? err) };
  }
}
