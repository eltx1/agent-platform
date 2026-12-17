# Lord AI operator guide

## Rollout

The web release is managed by the existing tested release branch. Confirm the current revision and service health before changing any external worker. The WebView applications consume the same web UI. No store release is part of this rollout.

Use the shared upgrade procedure in [the deployment instructions](../README.md) for a host already serving all accounts. Use only the exact reviewed commit installed in the web release. The upgrade checks for live sessions, active work, matching public files, service ownership and available capacity. If the gate fails, resolve the condition before retrying. Preserve the recovery directory. Do not post credentials or environment contents in logs.

After the host upgrade, run a harmless browser task on a test account. Compare the displayed desktop with the task status, request control, verify the private session and hand the browser back. A second login must never inherit the viewer ticket. Start with a read-only test page. For an action request, decline the first prompt and verify that no change occurs. Use a fresh request to test approval. A preflight task review lasts 24 hours. An in-progress action approval lasts 45 seconds and is bound to a single pending call and owner. Use private control to type sensitive data.

## Operator controls

Routes are existing gateway identifiers. Set the provider, enabled state, image capability and prices per million input and output tokens. API rate fields are integer US cents per million. The ledger stores model costs in millionths of a dollar. Set each plan channel, then apply member exceptions as needed. Turning a plan channel or its upstream provider off takes precedence for its selected route. The admin panel does not store provider credentials. Verify the image capability with a new sample image after changing routes. A missing usage report or rate makes the cost unknown.

The monthly UTC view subtracts refunds, registered expenses and priced model requests from receipts. Record adjustments once. The optional signed subscription adapter accepts a settlement object containing a unique provider transaction id, kind (income or refund), currency USD, positive integer cents and occurred in epoch milliseconds. Reuse the same transaction id for retries. A refund has its own id and revision. The existing signature covers the complete body using BILLING_ADAPTER_SECRET. Use the adapter only after the payment processor has verified the amount. Do not enter the same receipt manually and via the adapter. Plan assignments by themselves do not count as revenue.

## Connected services

- Register an OAuth application for GitHub with callback https://lordai.net/api/links/github and configure GITHUB_OAUTH_ID and GITHUB_OAUTH_SECRET in the web service environment. The secret also protects stored tokens. Rotation requires members to reconnect. Consent is limited to read:user. A member can disconnect locally and revoke access on GitHub. Public issue lookup works without a personal account.
- WebRTC uses a single in-memory web process. Restarting it ends active rooms. Direct connections use STUN, may disclose peer addresses and can fail on restrictive networks. For relay-only media, configure LIVE_TURN_URL and a matching LIVE_TURN_SECRET of at least 32 characters. Verify relay connectivity from separate networks. No server-side recording is enabled.
- Confirm the R2 CORS rule for https://lordai.net using Work tools → Connections → Test private upload. Verify the processing result. The sample remains private and is subject to the orphan cleanup job. Do not make the bucket public or add wildcard origins.
- Run the Node test suite under Node 24. Browser acceptance covers document import, sandbox restrictions, live video and voice. The isolated runtime workflow exercises the disposable host, tenant and viewer. Retain the separate production checks for the gateway, browser and signed uploads.
