import type { ExpoConfig } from "expo/config";

/**
 * Store Anomaly Tracker phone app (Phase 5).
 * Values that depend on your accounts come from environment variables, so no
 * account ID is written in the code. See mobile/SETUP.md.
 *   EXPO_PUBLIC_API_URL  the app's backend, e.g. https://store-anomaly-tacker.vercel.app
 *   EAS_PROJECT_ID       from `eas init` (needed for push notifications)
 *   IOS_BUNDLE_ID / ANDROID_PACKAGE  your identifiers (placeholders below until you choose them)
 */
const config: ExpoConfig = {
  name: "Anomaly Tracker",
  slug: "store-anomaly-tracker",
  scheme: "storeanomalytracker",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  splash: {
    image: "./assets/splash-icon.png",
    resizeMode: "contain",
    backgroundColor: "#0E7C7B",
  },
  ios: {
    // TODO(open decision): bundle identifier, e.g. com.thenextsprout.anomalytracker
    bundleIdentifier: process.env.IOS_BUNDLE_ID || "com.example.anomalytracker",
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    // TODO(open decision): package name, e.g. com.thenextsprout.anomalytracker
    package: process.env.ANDROID_PACKAGE || "com.example.anomalytracker",
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#0E7C7B",
    },
    // FCM V1 credentials for push: download from Firebase, keep out of git (see SETUP.md).
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
  plugins: [
    [
      "expo-notifications",
      {
        icon: "./assets/notification-icon.png",
        color: "#0E7C7B",
      },
    ],
    "expo-secure-store",
  ],
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL || "https://store-anomaly-tacker.vercel.app",
    ...(process.env.EAS_PROJECT_ID ? { eas: { projectId: process.env.EAS_PROJECT_ID } } : {}),
  },
};

export default config;
