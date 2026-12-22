# MyTradingGears Android App

Native Kotlin `WebView` wrapper (`com.mytradinggears.app`, Android 8.0+ / API 26+) that packages the full offline-capable `market_charts.html` charting suite and offline User Guides (EN + 简体中文) into a standalone `.apk`.

## Android-Specific Capabilities

- **Single shared codebase:** Bundles `market_charts.html` and `docs/` via `WebViewAssetLoader` (`https://appassets.androidplatform.net/assets/`), keeping full feature parity with desktop.
- **Background Note Alerts:** Syncs scheduled Note Alerts to Android `AlarmManager` + `NotificationManager` (`NoteAlertScheduler`, `NoteAlertReceiver`, `BootCompletedReceiver`) so alerts fire even when the app is closed or after device reboot. Tapping a notification opens the exact symbol, timeframe, and note.
- **Watchlist-first mobile navigation:** Launches directly onto the first Watchlist panel full-screen; tapping any watchlist item jumps immediately to its bar chart; pressing the Android Back button or swiping left from the right edge returns smoothly to the Watchlist panel.
- **Touch & mobile UX:** Two-finger pinch-to-zoom & pan, 520 ms long-press chart context menu, and edge-to-edge display with IME/system-bar insets.
- **Native file import/export:** Supports Fidelity CSV & `user_state.json` import via Android's document picker (`ACTION_OPEN_DOCUMENT`) and PNG/JSON exports via `ACTION_CREATE_DOCUMENT`.
- **In-app User Guide:** Opens the offline English or Simplified Chinese User Guide in a dedicated `GuideActivity` without disturbing the active chart.

## Building via GitHub Actions (Recommended)

Every push to `main` touching `src/`, `py/`, `android/`, or `docs/` (or manual trigger via **Actions → Build Android APK → Run workflow**) automatically:

1. Rebuilds `market_charts.html` and runs `tests/test_python_suite.py`.
2. Syncs `market_charts.html` and `docs/` into `android/app/src/main/assets/`.
3. Builds `MyTradingGears.apk` and uploads it as a workflow artifact (`MyTradingGears-Android-APK-v*`).

To install on an Android device, download the artifact zip, extract `MyTradingGears.apk`, and open it on your phone (enable **Install unknown apps** if prompted).

### Optional: Signed Release APKs

Add these four repository secrets in GitHub (**Settings → Secrets and variables → Actions**) to automatically build signed release APKs alongside debug builds:

- `ANDROID_KEYSTORE_BASE64`: Base64-encoded `.jks`/`.keystore` file (`base64 -w0 release.keystore`)
- `ANDROID_KEYSTORE_PASSWORD`: Keystore password
- `ANDROID_KEY_ALIAS`: Signing key alias
- `ANDROID_KEY_PASSWORD`: Signing key password

## Building Locally (Optional)

With Android SDK (API 35), JDK 17, and Gradle 8.11.1 installed:

```bash
python3 build_market_charts.py
python3 py/sync_android_assets.py
cd android
gradle assembleDebug
# APK output: android/app/build/outputs/apk/debug/app-debug.apk
```
