# Google sign-in and registration

## Member experience

The landing page and `/#signup` offer Google first. A new verified Google identity gets one workspace with a random public handle. Returning with the same Google identity opens that workspace on any supported device.

The `/#login` screen only opens existing accounts. An unlinked Google identity on this screen prompts the visitor to choose **Create account** or use their existing password. A password member should sign in first, then use **Account security** to confirm their password and link Google. The link lasts for the life of the account. The five-minute linking challenge is bound to that member's current session. A Google identity already associated with another workspace cannot be reassigned or merged.

The service identifies each Google account by its stable Google subject. Email addresses are neither stored for sign-in nor used to infer ownership. One person can still hold multiple legitimate Google accounts. This control reduces disposable password accounts and duplicate registrations with the same Google identity.

## Administrator control

Open **Administration → Overview → Password registration**. The administrator designated by `PLATFORM_ADMIN_ID` can enable or disable registration with a single click. The operation is recorded in the audit log. Changes apply on the server immediately, including to old browser tabs. Existing passwords, Google login and active sessions continue to work.

| Configuration | Behavior for new accounts |
| --- | --- |
| No Google client has ever been configured and the administrator has made no choice | Password registration is available for initial setup |
| First startup with a Google client and no previous administrator choice | Google only |
| Administrator enables password registration | Password registration and Google whenever configured |
| Administrator disables password registration | Google only, or all registration paused if Google is unavailable |

The first configured startup and explicit administrator changes persist in SQLite. Removing the client ID never reopens a closed password registration policy. Reinstalling the client ID preserves the administrator's explicit choice. A stale admin page reloads the latest policy on revision conflict.

## Deployment

1. Verify access to an existing administrator account and back up the database. Set `APP_ORIGIN` to the exact HTTPS site origin. Use a separate Google project or test origin when validating changes outside production.
2. The exact origin `https://lordai.net` uses the public web app configuration in `lib/lord-google.mjs`. Firebase Authentication must have the Google provider enabled and `lordai.net` in Authorized domains. Keep the default `lord-ai-c7113.firebaseapp.com` auth handler registered. Public SDK identifiers are separate from OAuth secrets and Admin credentials. Keep privileged APIs on separate restricted keys. Gmail and Drive have independent configuration.
   - Any explicit `GOOGLE_CLIENT_ID` selects direct Google Identity Services instead. Register the exact JavaScript origin for that web client in Google Cloud.
   - With no direct client, `LORD_FIREBASE_GOOGLE=0` disables Firebase for recovery. The admin registration policy and existing password login are preserved. Additional installations have no default Google configuration. Use `LORD_FIREBASE_GOOGLE=1` only for approved origins or isolated tests with mocked authentication.
3. For mobile, use OAuth clients in the same project. Match the Android client to package `new.ai.lordai.net` and the SHA-1 fingerprint of the certificate actually signing the installed app. For Play distribution, check the Play App Signing certificate. Match the iOS client to the bundle ID and configure its URL scheme in the native build. See the [mobile setup](../mobile/README.md).
4. Set `GOOGLE_NATIVE_CLIENT_IDS` to the comma-separated list of trusted Android and iOS OAuth client IDs. The signed audience must always match the web client. When present, the authorized presenter must match the web client or one of the allowlisted native IDs. The client receives the public web ID and, in Firebase mode, the public SDK configuration.
5. Restart the web service. New builds must be able to fetch Google's signing keys. Check the website's popup flow, then run the device checklist below. An older wrapper without a native Google bridge shows an update or external-browser hint. Existing password login remains available.
6. Verify that public signup behaves as intended before ending the administrator session. If provider enrollment is unavailable, the administrator can temporarily enable password registration from the overview. Keep the server code and versioned static assets together when rolling back.

## Authentication protocol

Firebase web sign-in uses the popup flow with an in-memory Firebase session. The browser obtains a fresh Firebase ID token and signs out of the temporary session. The server verifies the RS256 signature against the Firebase Secure Token certificates, checks the project, issuer, expiry, verified email and Google provider, and requires a single Google subject. The Google subject is shared with the native sign-in path. The Firebase UID is never used to match a Lord account.

Firebase tokens do not carry the Lord challenge. The same-origin JSON request includes a separate challenge and the page verifier for login or a password-confirmed session for linking. The server requires Google authentication within the last two minutes and after challenge issuance with a five-second clock tolerance. An atomic, short-lived record prevents reuse of the same Google authentication event with another challenge or a refreshed token.

### Direct and mobile Google ID tokens

The client requests a challenge from `POST /api/auth/google/start`. It retains a random verifier in page memory and passes only the separate nonce to Google. The login request to `POST /api/auth/google` carries the ID token, verifier and explicit signup intent. Both requests require same-origin JSON. The server checks Google's signature, issuer, audience, presenter, verified email claim, issue time, expiry, subject and matching challenge. Each successful login consumes its challenge within ten minutes. Account creation, challenge consumption and session insertion share a transaction. Login and account linking use separate challenges.

Google Identity Services handles direct browser sign-in when explicitly configured. The native apps invoke their platform identity APIs and supply the signed result to the trusted page. Google authorization pages stay outside the app's embedded browser. Do not log ID tokens, verifiers, cookies, or sign-in request bodies.

## Verification

Run from the repository root using Node 24 and Playwright with Chromium.

```sh
node --test test/firebase-login.test.mjs test/google*.test.mjs test/registration.test.mjs
CHROME_BIN=/path/to/chromium python3 test/google_browser.py
CHROME_BIN=/path/to/chromium python3 test/google_browser.py --firebase
```

The browser test uses disposable local keys, mock provider callbacks and real server sessions. It exercises direct and Firebase web flows, popup cancellation, Android and iOS bridge contracts, cross-device identity reuse, Android logout, password login, and an admin policy change while an old signup form remains open. The Node tests also cover invalid tokens, replay, concurrent attempts, expiration, policy conflicts, permissions and account linking.

Live verification still needs a configured staging origin, a real test Google account and signed mobile builds. Check cancellation and retry, logout and return, cross-device workspace continuity, password-member linking, rejection of an already linked identity, and the disabled-registration response in an older tab. Confirm the administrator can restore signup during a provider outage.

## Google references

- [Sign in with Google through Firebase](https://firebase.google.com/docs/auth/web/google-signin)
- [Verify Firebase ID tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
- [Firebase web API keys](https://firebase.google.com/docs/projects/api-keys)
- [Set up the web client and browser security headers](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)
- [Verify an ID token on the server](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
- [Google Identity Services JavaScript configuration](https://developers.google.com/identity/gsi/web/reference/js-reference)
- [OAuth policies for embedded user agents](https://developers.google.com/identity/protocols/oauth2/policies)


## Connecting a service from an existing workspace

The optional [temporary connection](app-connections.md) is initiated on the selected service card. In Firebase mode `lord-read` and `lord-login` are separate in-memory Auth instances. Granting a data scope never invokes Lord account linking. The sign-in client alone cannot supply a durable Gmail or Drive refresh token. Use the administrator setup for saved connections. Test that the member handle is unchanged, sign-in still works and a preview loads before reporting a usable integration.
