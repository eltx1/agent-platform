# Confirming production without OVH

**Manual, already available:** Sign in to Lord AI with your normal account.
Open **Work tools → Workspace → Workspace version** (**أدوات العمل ← مساحة الإيجنت ← إصدار مساحة العمل**).
Compare the displayed Web and Task service prefixes with the expected promoted
commit. "Unconfirmed" means there is no fresh independent worker receipt.
This check does not give the viewer any admin permissions.

**Optional machine check:** This code does not turn on monitoring or issue a
credential. The GitHub repository is public: do not publish production
deployment receipts to it. With separate operator approval, an authorized
monitor with a suitable private secret store can read
`https://lordai.net/api/ops/release-receipt` using a dedicated bearer
credential. This is not a GitHub, Lord AI, or OVH login, and it cannot read
accounts, jobs or logs or perform any action.

- Keep the endpoint disabled unless a private monitor is available. To
  enable it, generate a unique random 32-byte base64url token in the
  approved secret store. The protected web environment receives **only**
  its lowercase SHA-256 digest, computed over the exact textual token
  without a newline, as `LORD_RELEASE_RECEIPT_TOKEN_SHA256`. Do not enter
  the token in chat, a URL, a command-line argument, an issue, or a log.
  Provisioning/rotation/removal and any web restart must be reviewed separately.
- Keep the existing TLS reverse proxy, loopback application listener, standard
  Host and X-Forwarded-Proto settings, and edge security settings. The
  receipt route requires the configured HTTPS vhost via the local reverse
  proxy. If the monitor receives an edge challenge or denial, stop and report
  it; do not attempt a bypass or add a public health-header exception.
  Verify the route remains uncached and never log Authorization headers.
- Send a valid bearer only to the exact Lord AI HTTPS receipt endpoint; do not
  forward credentials across redirects. Where approved, feed it to
  `node infra/check-release-receipt.mjs EXPECTED_40_CHARACTER_SHA` via
  private stdin injection from the monitor's secret store. This repository
  does not make any assumptions about Dot's secret storage or network path.
  Exit 0 means both exact process revisions match the expected SHA, exit 1
  means a response was received but confirmation is pending, and exit 2 means
  the receipt is unavailable/invalid.
- A disabled route, missing/wrong credential, non-GET request or query string
  returns 404 without release data. Success returns only `web`, `worker`, and
  `aligned`, with `Cache-Control: no-store`. Null means unconfirmed. A stale
  worker heartbeat suppresses its revision. Pick the expected SHA from the
  successful, promoted GitHub workflow and match both exact revisions;
  web/worker alignment alone could describe an older release.
- This records the web and task worker builds, not OpenClaw or OmniRoute
  container versions or feature test results. It is not a reason to restart a
  worker with work in flight. If automation cannot confirm and someone
  already has authorized host access, compare the release symlink and both
  services' actual process working directories. Otherwise report exactly
  which evidence remains missing.
