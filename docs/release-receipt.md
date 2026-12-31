# Confirming production without OVH

**Manual:** Sign in to Lord AI with your normal account. Open **Work tools →
Workspace → Workspace version** (**أدوات العمل ← مساحة الإيجنت ← إصدار
مساحة العمل**). Compare the Web and Task service prefixes with the promoted
commit. "Unconfirmed" means there is no fresh task worker receipt. No admin
permissions are needed.

**Optional machine check:** The API is disabled until a reviewed Ed25519
public verification key is pinned in `lib/release-receipt-pin.mjs`. This
file accepts only the 32-byte public JWK `x` value, encoded as canonical
base64url. No OVH sign-in, environment file, firewall, remote key retrieval,
or host credential is required. Changing/removing this public pin through
ordinary reviewed release or rollback revokes the old key once the new
code runs. Removing the monitor's secret immediately stops new signatures
by that monitor, but does not invalidate already-issued proofs before they
expire or revoke a compromised signer before the public pin is removed.

- Generate a dedicated key in approved secret custody. Store only the
  Ed25519 private key (PKCS#8 DER, base64url) in the monitor's secret store.
  For the approved GitHub `lord-release-monitor` environment, the secret is
  `LORD_RELEASE_RECEIPT_SIGNING_KEY`. Keep environment deployment protection
  restricted to trusted `main`; never supply credentials to pull-request
  workflows, or put any private material in chat, logs, URLs or the repo.
  Public GitHub checks show only status, never any received payload.
- Signed requests are limited to `GET https://lordai.net/api/ops/release-receipt`
  through the configured TLS reverse proxy. The signature covers a protocol
  tag, method, origin, path, issued Unix second and single-use 16-byte nonce.
  Use the shipped signer rather than hand-building a credential. Keep hosts'
  clocks synchronized. The proof expires after 30 seconds; in-process nonce
  tracking prevents replay within that window, but does not persist across
  process restarts. Never log an Authorization header.
- Keep the TLS reverse proxy, loopback listener, and edge policy unchanged.
  If the monitor receives a Cloudflare challenge or denial, report it. Do not
  bypass it, add a public revision header, or weaken cache protections.
  Disabled configuration, bad proofs and wrong methods return 404. A successful
  response is uncached. It contains the web revision, fresh worker revision
  and alignment. On an aligned live deployment it also carries coarse media
  and evaluator readiness. It never returns accounts, tasks, or logs.
- Monitor source is the trusted workflow commit only; no workflow-run artifacts
  or triggering branch code is executed. The workflow compares authenticated
  web and worker revision against the exact promoted ref, then re-reads the
  ref before declaring success. Aligned but older releases do not count.
  It checks for alignment at most 16 times while a worker may be draining work.
  The short evaluator observation described below is separate.
- Outside GitHub, use `node infra/check-release-receipt.mjs EXPECTED_40_CHARACTER_SHA`
  with private signing key delivered via stdin by an approved secret provider.
  Exit 0 means both versions matched, exit 1 means not yet confirmed, and exit 2
  means invalid/unavailable. Redirects are refused. This verifies the web and
  task worker builds, not the engine images or functional task results.

## Readiness after promotion

After authentication and web/worker alignment the release endpoint can include
fixed readiness labels. The monitor validates the fields again before printing.
It reads no account or financial records. No prompt, provider name, model ID,
credential, amount, latency measurement or observation timestamp is included.

- Routing uses an observation from the existing signed evaluator, no older
  than ten minutes and received after the web release was first observed.
  Separate flags indicate primary and secondary chat and agent membership.
  Qualification progress reports passed trials over reported trials and
  accepts only bounded non-negative integers. Membership does not prove an
  end-to-end task succeeded.
- Backfill status describes signed scan replies. Complete requires a finished
  priority scan with every window answered and no overfull response. Partial
  means some scan evidence is available. Pending means none is confirmed.
  For up to 24 hours a priority scan can survive a new web revision if the
  scan time, month, signed order and release audit agree and the scan has
  not expired. Unrelated old probes cannot establish completion.
  Only the administrator's finance panel establishes actual cost coverage.
- A latency sample is present when at least one valid completed native chat
  was measured entirely after this release started. That flag cannot establish
  the P95 or prove a speed improvement.
- A new release without a fresh rollout can trigger up to three additional
  signed checks with backoff over roughly 95 seconds. A new rollout still
  queued or testing can receive one more check after up to one minute when
  enough workflow time remains. Established releases skip this warmup.
  A missing rollout is reported as unavailable. Qualification does not gate
  deployment. Invalid receipts, authentication errors, stale revisions and
  a changed promotion still prevent confirmation.

## Cloudflare and on-host evidence

The monitor records a validated Ray ID for blocked requests. Use it in
Cloudflare Security Events to identify the exact rule and action. A bot
challenge is a failed verification even if promotion succeeded. No challenge
page, redirect or unauthenticated health check qualifies as a receipt.

If the receipt URL is protected by a Cloudflare Access application, use a
dedicated Service Auth policy for that path and supply both
`LORD_CF_ACCESS_CLIENT_ID` and `LORD_CF_ACCESS_CLIENT_SECRET` in the protected
GitHub environment. Leave both unset without Access. Access identity does
not override WAF or Bot Fight Mode. Keep the main site protections in place.
The service credentials are never forwarded across redirects or to GitHub.

An authenticated administrator can also use **Operations → Running release**
to compare the full web and worker hashes with the promoted SHA. This reads
the running application directly. The worker must have sent a heartbeat in
the last 15 seconds. Aligned hashes alone do not confirm the latest release.

## Automatic origin checks

Every 12 seconds a production web process checks the selected host revision,
the fixed loopback health endpoint and the active worker heartbeat. The target
must stay stable across the check. An invalid target, stalled heartbeat,
rollback or an observation older than 30 seconds cannot show as verified.
Results stay in memory and are visible in Admin → Operations. No new public
endpoint, credentials, host privileges or worker restarts are needed.

The origin check and GitHub verification answer different questions.
The local result establishes convergence on the selected host commit.
A signed external check also compares the live services with release/staging.
A Cloudflare challenge keeps that result unconfirmed. To diagnose, inspect
the Ray ID in Security → Analytics → Events. The standard Bot Fight Mode
runs separately from custom rules and cannot be excluded with a path rule.
Keep protection enabled. See [Cloudflare's product limitations](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/).

### Checking the interface

The signed monitor checks an additional digest on the authenticated response.
It hashes the loaded sources listed in the [interface manifest](../lib/interface-delivery.mjs),
including the home page, workspace, Lord Apps, voice, video and admin assets. Both member and guest entry points in
Arabic and English must reference the current asset revision. GitHub checks
that digest against the exact promoted revision after verifying the active web
and worker. If the trusted checkout is newer, the monitor reads the listed
source files at the promoted commit through GitHub. It never executes them.
It then rechecks the promoted ref before reporting success.
The response body still contains no user or request data. This verifies the
origin and cannot demonstrate device rendering or cache behavior.

Admin → Operations also distinguishes web and Android signals from signed-in
clients. The app reuses state and usage requests to indicate the version of
the stylesheet loaded with its JS. Only two booleans are kept in memory per
web process. These signals are untrusted, reset on restart and are never used
for access or automatic promotion. Absence is inconclusive. A stale open page
offers a manual refresh when it sees a newer version, with a draft warning.
Tabs opened before this feature need one normal fresh navigation first.
