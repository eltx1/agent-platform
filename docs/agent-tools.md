# Lord AI operator guide

## Rollout

The web release is managed by the existing tested release branch. Confirm the current revision and service health before changing any external worker. The WebView applications consume the same web UI. No store release is part of this rollout.

Use the shared upgrade procedure in [the deployment instructions](../README.md) for a host already serving all accounts. Use only the exact reviewed commit installed in the web release. The upgrade checks for live sessions, active work, matching public files, service ownership and available capacity. If the gate fails, resolve the condition before retrying. Preserve the recovery directory. Do not post credentials or environment contents in logs.

After the host upgrade, run a harmless browser task on a test account. Compare the displayed desktop with the task status, request control, verify the private session and hand the browser back. A second login must never inherit the viewer ticket. Start with a read-only test page. During live preview a pending review appears directly above the screen, and remains accessible from the task or the approvals inbox. For an action request, decline the first prompt and verify that no change occurs. Use a fresh request to test approval. A preflight task review lasts 24 hours. An in-progress action approval lasts 45 seconds and is bound to a single pending call and owner. Use private control to type sensitive data.

### Native workspace acceptance

Open [Agent workspace](https://lordai.net/#agent-workspace) as a member. A host with `native: 1` enables the controls. Check the workspace, inspect eligible skills, load preferences and a memory note for one role, then compare a second role. Read the seven-day usage view. Test a two-turn project conversation, start fresh and confirm isolation. Use disposable tasks for history changes. Raw session keys, file paths and credentials must stay out of browser responses.

In Admin → AI & costs → OpenClaw and agent permissions, verify that the gateway inventory distinguishes reference entries, methods observed at handshake and methods wired to the application. Inspect a test plan and its change history. Confirm that members cannot access admin calls or select another owner. The [Arabic reference](openclaw-features.ar.md) maps the controls to the pinned implementation and records remaining gaps.

### Offline gateway verification

On a shared host with an idle runtime and sufficient reserved capacity, use the reviewed `infra/tenant/live/verify-native.mjs` as the unprivileged `agent-tenant` user with Node 24 and the existing rootless Docker socket. Extract the reviewed `infra/tenant` source to a temporary root-owned directory readable by that account. Keep production credentials and environments outside the directory. The script uses the installed image with networking disabled, no customer volumes, and a deterministic in-container model. It checks the actual gateway protocol, profile isolation, managed writes, discovery, usage, and project continuity. Verify its exit status and final cleanup line. This test does not exercise the public internet, a real provider, production permissions, or deployment rollback. Never run `test/tenant-host-trial.sh` on an installed server.

### Guided page reading

In Work tools → Connections → Read a webpage, specify a public HTTPS page and the question to answer. The task consumes one Agent allowance. Avoid sign-in pages, credentials, private addresses, query strings and URL fragments. Use the task details or Watch agent to read the exact browser action before choosing Approve once or Decline. During startup, the preview waits for the same task for up to 90 seconds. Only the reviewed destination may be opened. The reader uses the returned target ID for the snapshot and removes all tools before sending up to 20,000 characters of page data for analysis.

If the target cannot be verified, check the task outcome before creating another task. A pending step must be resolved before requesting private control. Take over after task waits for the current task to finish. Private control uses the same account profile in a separate session. Do not assume the same tab will stay open. Resume agent ends private control.

## Operator controls

Routes are existing gateway identifiers. Load available routes requests the catalog from the preconfigured loopback gateway, accepts route identifiers only, and fills suggestions on the new route input. The admin must still decide which entries and permissions to enable. Set the provider, enabled state, image capability and prices per million input and output tokens. API rate fields are integer US cents per million. The ledger stores model costs in millionths of a dollar. Set each plan channel, then apply member exceptions as needed. Turning a plan channel or its upstream provider off takes precedence for its selected route. The admin panel does not store provider credentials. Verify the image capability with a new sample image after changing routes. A missing usage report or rate makes the cost unknown.

Signed settlements retain the plan supplied on each payment event. Manual entries can use a specific plan or the general group. Shared overhead remains unallocated. The monthly UTC view subtracts refunds, registered expenses and priced model requests from receipts. Record adjustments once. The optional signed subscription adapter accepts a settlement object containing a unique provider transaction id, kind (income or refund), currency USD, positive integer cents and occurred in epoch milliseconds. Reuse the same transaction id for retries. A refund has its own id and revision. The existing signature covers the complete body using BILLING_ADAPTER_SECRET. Use the adapter only after the payment processor has verified the amount. Do not enter the same receipt manually and via the adapter. Plan assignments by themselves do not count as revenue.

## Connected services

- Register an OAuth application for GitHub with callback https://lordai.net/api/links/github and configure GITHUB_OAUTH_ID and GITHUB_OAUTH_SECRET in the web service environment. The secret also protects stored tokens. Rotation requires members to reconnect. Consent is limited to read:user. A member can disconnect locally and revoke access on GitHub. Public issue lookup works without a personal account.
- WebRTC uses a single in-memory web process. Restarting it ends active rooms. Direct connections use STUN, may disclose peer addresses and can fail on restrictive networks. For relay-only media, configure LIVE_TURN_URL and a matching LIVE_TURN_SECRET of at least 32 characters. Verify relay connectivity from separate networks. No server-side recording is enabled.
- Confirm the R2 CORS rule for https://lordai.net using Work tools → Connections → Test private upload. Verify the processing result. The sample remains private and is subject to the orphan cleanup job. Do not make the bucket public or add wildcard origins.
- Run the Node test suite under Node 24. Browser acceptance covers document import, sandbox restrictions, live video and voice. The isolated runtime workflow exercises the disposable host, tenant and viewer. Retain the separate production checks for the gateway, browser and signed uploads.
