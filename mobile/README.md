# Social banners on Android and iOS

Both wrappers use the application identifier `app.superintelligent.workspace`.
The Google Ad Manager **application IDs** are different for the two operating
systems. Use the IDs for this specific app from Inventory → Apps. Enter the
corresponding **ad unit paths** in Administration → Ads → Android or iOS.
Each native placement expects a 320 × 50 GAM banner in the Social feed.
Changing a unit or disabling the surface works remotely. Changing an app ID
requires a new binary.

## Build and verify

| Build | Android Gradle property | iOS Xcode build setting | Behavior |
| --- | --- | --- | --- |
| Debug | default | default | WebView integration, no native requests |
| Debug with Google samples | `-PgamTestAds=true` | `GAM_TEST_ADS=YES` | Google's sample app ID and fixed-size test unit only |
| Release | `android` in `gam-app-ids.json` | `ios` in `gam-app-ids.json` | Production app ID, eligible units only |

The shared `mobile/gam-app-ids.json` contains two public application IDs.
An empty string disables native ads for that platform. Without this file
both builds default to WebView integration. Local Release builds can override
the values with `-PgamAppId=…` and `GAM_APP_ID=…`. Release ignores debug test
flags and rejects Google's sample app IDs. Do not store credentials here.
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

## Web contract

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
