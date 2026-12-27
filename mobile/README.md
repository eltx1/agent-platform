# Lord AI mobile apps

Android uses `new.ai.lordai.net`. The iOS bundle ID remains `app.superintelligent.workspace`.

## What a web release changes

Android and iOS load the shared workspace from the configured HTTPS origin. The web deployment updates pages and scripts. Native features require a separately built and installed wrapper. **Admin → Operations** records whether a client reported the loaded web revision. Verify the installed Android version with `adb shell dumpsys package new.ai.lordai.net` and inspect `versionCode` and `versionName` separately. See [delivery signals](../docs/release-receipt.md).

### Voice and local file checks

- Current native wrappers advertise `LordVoice/2` and accept `ar-EG`, `ar-SA`, `ar-AE`, `ar-JO`, `en-US` and `en-GB` when the device provides the corresponding voice services. Older native bridges offer Egyptian Arabic and US English. Test permission denial, cancellation, backgrounding, interruption, review before sending and playback. Check the [Arabic voice guide](../docs/lord-voice-media.ar.md) for the difference between a connection probe and a microphone test.
- A compatible Android WebView exposes `LordFileSave` to the trusted workspace's main frame. The [document policy](android/app/src/main/java/net/lordai/mobile/DocumentPolicy.java) checks supported content and the 16 MiB limit. The [file handler](android/app/src/main/java/net/lordai/mobile/WorkspaceFiles.java) opens the Android document picker for CSV, PDF, PNG and translated DOCX exports. The user chooses the destination. A new web page alone cannot add this bridge to older installations.
- Test each local output in [Lord Apps](../docs/lord-apps.ar.md). Cancel once, retry, reopen the saved file in an independent reader and verify the bytes or page, row and image dimensions. Separately test a completed task download with its authenticated origin. Exercise multiple file selection and confirm the app discards a pending save when the workspace changes.
- Run `node --test test/android-files.test.mjs test/android-settings.test.mjs test/voice.test.mjs` from the repository root. On a disposable Linux runner with KVM and the SDK use the [WebView workflow](../.github/workflows/android-webview.yml). It runs `bash test/android_webview.sh` on an API 35 emulator with a synthetic audio fixture. Record the exact checks exercised. It cannot verify a Play installation, physical microphone acoustics or natural dialect accuracy.

## Sign in with Google

Build new apps to use the native Google account picker. Older wrappers can
continue to use their existing password accounts. They show a browser or
update prompt for Google. Closing password registration does not affect
existing password accounts. Only an administrator can change enrollment.

1. The canonical server provides the Firebase project's public Web client ID.
   Keep it as the native token audience. A direct `GOOGLE_CLIENT_ID` override
   changes the expected audience and selects direct identity services on web.
   See [Google configuration](../docs/google-signin.md).
2. Register an Android OAuth client for `new.ai.lordai.net` with the SHA-1
   fingerprint of the **Play app signing** certificate. For local builds,
   register each actual test signing certificate separately. Configure test
   presenters only in the test environment.
3. Register an iOS OAuth client for `app.superintelligent.workspace`.
   Set `LORD_GOOGLE_IOS_CLIENT_ID` in the Xcode build settings or pass
   `LORD_GOOGLE_IOS_CLIENT_ID="$LORD_GOOGLE_IOS_CLIENT_ID"` on the
   `xcodebuild` command line. The pre-build script generates the iOS client
   entry and reversed callback scheme together. By default, including the
   existing CI job, it omits both and keeps the iOS bridge disabled.
4. Set the server's `GOOGLE_NATIVE_CLIENT_IDS` to a comma-separated list of
   approved native OAuth client IDs for that environment. Keep client secrets
   out of app builds. Firebase app IDs and ad IDs are separate.

The workspace top-level page sends the Web client ID and server nonce to
`LordGoogle`. [Android Credential Manager](https://developer.android.com/identity/sign-in/credential-manager-siwg)
and the [iOS Google Sign-In SDK](https://developers.google.com/identity/sign-in/ios/start-integrating)
use the native picker. The requesting document gets one response, invalidated
on navigation. Only the server can validate the token and issue a Lord session.
On Android, logout also clears credential provider state. On iOS, the app
clears local Google SDK state after capturing the result.

Before shipping, run `node --test test/google-mobile.test.mjs` with JDK 17.
On each signed test build verify first sign-in, repeat sign-in, account
switching after logout, cancellation and retry, and linking an existing
password account without losing history. Navigate away or reload during
the picker and check that no session is created from the old response.
Test first-party HTTPS only. Confirm embedded frames cannot open the picker.
Never capture ID tokens, verifier values or cookies in test logs.

## Social banners on Android and iOS

The Google Ad Manager **application IDs** are different for the two operating
systems. Use the IDs for this specific app from Inventory → Apps. Enter the
corresponding **ad unit paths** in Administration → Ads → Android or iOS.
Each native placement expects a 320 × 50 GAM banner in the Social feed.
Changing a unit or disabling the surface works remotely. Changing an app ID
requires a new binary.

### Build and verify

| Build | Android Gradle property | iOS Xcode build setting | Behavior |
| --- | --- | --- | --- |
| Debug | default | default | WebView integration, no native requests |
| Debug with Google samples | `-PgamTestAds=true` | `GAM_TEST_ADS=YES` | Google's sample app ID and fixed-size test unit only |
| Release | `android` in `gam-app-ids.json` | `ios` in `gam-app-ids.json` | Production app ID, eligible units only |

The shared `mobile/gam-app-ids.json` contains two public application IDs.
Android release builds require the verified Horus app ID, production origin
and the registered Firebase Android client. An empty iOS ID disables native
ads on iOS. Never commit signing keys or client configuration.
CI reads each compiled APK manifest and application plist, checks the selected
app ID, checks the sample and disabled modes, and saves unsigned Release
artifacts separately from development builds. The Android release includes an
APK and an AAB. CI verifies the unsigned bundle and its embedded identifiers.
The separate Android test APK and iOS simulator test archive use Google sample
ads. Open Social in a session eligible for banners to exercise the integration.
The ordinary debug builds have native ads disabled. The Release archives still need
signing before installation or distribution.
A device without origin-scoped web messaging uses the WebView integration.

For a device test, configure a test deployment with an eligible placement,
build Debug with sample ads enabled and point `workspaceOrigin` or
`WORKSPACE_ORIGIN` at that HTTPS origin. Use Google test inventory during
development. Validate both of these cases before rollout.

1. With an eligible account, navigate to Social. Verify UMP forms where
   required. A filled banner occupies its own row below the WebView. No
   content is obscured. Opening ad privacy options removes the row. Switch
   routes, rotate, background the app and disconnect the network.
2. Disable the surface or master switch, clear its unit or use an ad-free
   account. After a fresh policy response, no banner should remain or load.
   With no further messages, the placement expires in 75 seconds. Verify
   there is no second web ad for the same placement.

For live delivery, check each GAM app's approval, published privacy messages,
the developer site on its store listing and the authorized seller entry
in `https://lordai.net/app-ads.txt`. Report real fill through GAM.
App signing, device verification and distribution are separate from web
deployment.

### Web contract

A native-capable wrapper advertises `AgentPlatformAndroid/2` or
`AgentPlatformIOS/2`. The top-level page sends **one JSON string** through
`window.LordNativeAds.postMessage` or
`window.webkit.messageHandlers.LordNativeAds.postMessage`.

- Send `{"unit":"/network/code"}` on eligible Social page loads and renew it
  after fresh checks every 30 seconds. Renewing a unit does not reload it.
- Send `{"unit":""}` to revoke the placement on any eligibility change.
- Send `{"privacy":true}` only when the user requests privacy options. An
  independent native control is available whenever UMP requires one.

Messages must come from the configured HTTPS origin and main frame.
The client does not pass prompts, credentials or account identifiers to GAM.
The SDK runs only after consent checks and an eligible native placement.
Native apps use the [Android UMP guide](https://developers.google.com/ad-manager/mobile-ads-sdk/android/privacy)
and [iOS UMP guide](https://developers.google.com/ad-manager/mobile-ads-sdk/ios/privacy).


## Lord AI Android release

The source targets **1.1.6 (10)** for `new.ai.lordai.net` and retains the Google Credential Manager bridge. This identifies the build in the checkout. Check the actual store track and installation separately.
The release check inspects its code and the Play Services provider in the
bundle alongside the Firebase app ID, package, shortcut and ad configuration.
Use the same upload certificate as 1.1.3 (7) and verify both signed outputs.
The Play listing introduced in 1.1.3 creates a separate install,
WebView profile and notification permission. Keep the previous registration
for earlier builds. Use `net.lordai.mobile` only for Java classes and generated
resources because `new` is a Java keyword. Android intents target the installed
ID with fully qualified component names. After Play enrollment, verify the
new listing in Ad Manager and use the Play app signing certificate for any
Play-only package restrictions, separately from the upload certificate.

Use JDK 17, Gradle 8.13 and Android SDK 36. Download the Android client file
for new.ai.lordai.net from the lord-ai-c7113 project in the
Firebase console. Place it in mobile/android/app/src/release/google-services.json.
For the main branch build, supply the file as LORD_ANDROID_GOOGLE_SERVICES_JSON
in Actions secrets. The release reads the project key from that protected input
and emits Firebase string resources for the registered new.ai.lordai.net client.
The earlier configuration with the same project key is supported. If a key is
rotated, refresh the input from the current Android registration. Debug builds
do not include Firebase configuration.
From the repository root run these commands before signing.

```sh
gradle -p mobile/android assembleRelease bundleRelease -PworkspaceOrigin=https://lordai.net
python3 mobile/verify-ads.py android bundle mobile/android/app/build/outputs/bundle/release/app-release.aab
```

### Build, signing and Play evidence

1. Check [Mobile wrapper builds](../.github/workflows/mobile.yml) for the exact source revision. A pull request or manual run can verify debug builds. The Android unsigned release steps run on an eligible `main` push with `LORD_ANDROID_GOOGLE_SERVICES_JSON`. If it is missing, a warning can coexist with a passing workflow and no release bundle.
2. Inspect the `Lord-AI-Android-bundle-unsigned` and `Lord-AI-Android-release-unsigned` artifacts, record their hashes privately and confirm the bundle and APK metadata checks. Use protected signing infrastructure and the registered upload key. Keep key files and passwords outside the checkout and build logs.
3. Verify the signed AAB with `jarsigner -verify -verbose -certs app-release.aab` and any signed test APK with `apksigner verify --verbose --print-certs app-release.apk`. Compare certificate fingerprints with the registered upload certificate. Never distribute the unsigned, debug or sample-ads artifacts as a production update.
4. Use the intended Play listing and track. Record upload acceptance, review status and rollout separately. Verify an actual update and fresh installation from that track. Recheck sign-in, native save and app privacy with the Play-signed build. These workflows do not publish to Play.

### Device policy

Deploy the policy API before device testing. Administration → Android controls
notifications, usage analytics and screen measurement. The Android app fetches
/api/mobile/android on resume and retains its last accepted revision offline.
A fresh installation waits for a valid policy. Users can decline both options
and revisit them from the App privacy launcher shortcut. The Android settings
screen links administrators to Firebase campaigns and analytics. Stop active
campaigns in Firebase separately, since inactive devices can still have tokens.

On a test phone, verify no analytics before opting in, deny notification
permission, then enable it and send a targeted test to that device. Check
foreground and background delivery, opening by tap, and disabling notifications.
Use Analytics DebugView to check screen names and ensure the payload excludes
conversation text and URLs. Disable each admin switch, resume the app and
verify that device choices cannot override the admin's decision.
Verify the Android placement /23374456398/LordAI/android_banner in Ads.
Use only test inventory or a designated test device during verification.
