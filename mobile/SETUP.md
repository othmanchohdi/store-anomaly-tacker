# Phone app setup (Phase 5)

Expo (React Native) app for iPhone and Android. It shows the store's health and anomalies and gets a push notification for each new anomaly. Architecture and API: [`../docs/PHASE-4-5.md`](../docs/PHASE-4-5.md).

Every step below is yours: they need your accounts. Nothing was created for you.

## 1. Before you start

- The backend must be deployed with the `phase-4-5` branch merged (it adds the `/api/v1` routes and two database tables; the migration runs on deploy).
- Node 20 or newer, and `npm i -g eas-cli`.
- A real phone for notifications: they don't work in simulators, and on Android they don't work in Expo Go, so you test with a **development build**.

## 2. Install and align versions

```bash
cd mobile
npm ci                          # versions are locked in package-lock.json (Expo SDK 54)
# optional, to move to the newest SDK first:
# npx expo install expo@latest && npx expo install --fix
npx tsc --noEmit                # typecheck
```

## 3. Accounts (you)

| Account | Why | Cost |
|---|---|---|
| Expo (expo.dev) | builds (EAS Build), push service, project ID | free tier is enough to start |
| Apple Developer Program | TestFlight and App Store, push on iPhone (APNs) | paid yearly membership |
| Google Play Console | Play Store, internal testing | one-time fee |
| Firebase project | Android push (FCM V1) | free |

## 4. Connect the app to your Expo project

```bash
eas login
eas init            # creates the project and prints its ID
```

Set the ID where builds can read it, either in your shell or as an EAS environment variable:

```
EAS_PROJECT_ID=<the ID from eas init>
```

Choose the store identifiers (they can't change after the first store upload) and set them the same way:

```
IOS_BUNDLE_ID=com.<your-company>.anomalytracker
ANDROID_PACKAGE=com.<your-company>.anomalytracker
```

`EXPO_PUBLIC_API_URL` is already set to `https://store-anomaly-tacker.vercel.app` in `eas.json`. Change it there if the backend moves to another domain.

## 5. Push credentials

- **iPhone (APNs):** run `eas credentials`, choose iOS, and let EAS create the push key with your Apple account (or upload a `.p8` key you made in the Apple Developer site).
- **Android (FCM V1):** in Firebase, add an Android app with the same package name, download `google-services.json` into `mobile/` (it is git-ignored) and set `GOOGLE_SERVICES_JSON=./google-services.json`. Then in Firebase, create a service-account key and upload it in `eas credentials` → Android → FCM V1.
- **Optional:** in the Expo project settings you can turn on "Enhanced push security". If you do, create an access token and add it to Vercel as `EXPO_ACCESS_TOKEN`. Without it, push works as is.

## 6. Try it on your phone

```bash
eas build --profile development --platform ios      # or android
```

Install the build on your phone, then:

1. Run `npx expo start --dev-client` on your computer and open the app.
2. In Shopify admin, open Store Anomaly Tracker → **Dashboard and phone** → **Show a pairing code**.
3. Type the code in the phone app and allow notifications.
4. Check the phone shows up in the list on that admin page, with notifications "On".
5. To test a notification, run a check from the Overview page when an anomaly is due, or send a test push from https://expo.dev/notifications with the phone's token (shown in the database row `ClientSession.pushToken`).

## 7. Store listings (you)

- `eas build --profile production --platform all`, then `eas submit`.
- App Store Connect and Play Console need: app name, description, screenshots, a privacy policy URL, support URL, and the data-safety / privacy answers. The app collects no personal data of shoppers; it stores a session token on the phone and sends the Expo push token and the device name to your backend.
- Apple reviewers need a way in: give them a test store and a fresh pairing code in the review notes (codes last 10 minutes, so plan a longer-lived review path or be available during review). This is an open point.

## Project layout

```
mobile/
  App.tsx                 app shell: pairing, tabs, notification taps
  app.config.ts           name, icons, identifiers (from env), plugins
  eas.json                build profiles
  src/lib/api.ts          API client (unit-tested from the repo's tests/)
  src/lib/format.ts       display helpers (unit-tested)
  src/notifications.ts    permission, Android channel, Expo push token
  src/storage.ts          session token in Keychain / Keystore
  src/screens/            Pair, Home, Anomalies, Anomaly, Settings
  assets/                 icon, adaptive icon, splash, notification icon
```
