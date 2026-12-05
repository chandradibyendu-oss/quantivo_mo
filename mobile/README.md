# Quantivo mobile (Expo)

Pilot API: `https://qmo-api.dibyenduchandra.com`  
Local Expo Go still uses `.env.local`. Preview APKs bake the same URL via `eas.json`.

## Expo Go (laptop Wi‑Fi)

```powershell
cd mobile
npx expo start --lan --port 8081
```

Do not set `$env:EXPO_PUBLIC_API_URL` in the shell; `.env.local` supplies it.

## Preview APK (no Expo Go)

One-time:

```powershell
cd mobile
npm install
npx eas-cli login
npx eas init
npx eas update:configure
npx eas build -p android --profile preview
```

Install the downloaded APK on the phone. After that the phone does not need the laptop.

## Push JS/TS updates (no new APK)

For UI and logic changes that do **not** add native modules or change `app.json` native fields:

```powershell
cd mobile
npx eas update --channel preview --message "describe the change"
```

The installed preview APK checks the `preview` channel on launch and downloads the update.

Bump `expo.version` (and rebuild the APK) when you change native config, add a native module, or change the Expo SDK.

## Profiles

| Profile | Artifact | Update channel | Use |
| --- | --- | --- | --- |
| `preview` | APK | `preview` | Internal testing |
| `production` | AAB | `production` | Store later |
