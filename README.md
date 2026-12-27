# Lord AI

Lord AI is a bilingual workspace for Chat, Agent, Lord Apps, document editing, Social, messages and subscriptions. Start in **Agent → Lord Apps** to choose a guided tool, or type a task directly. Account permissions, service readiness and available tokens determine what can run. The [early product plan](docs/product-plan.ar.md) is historical.

## Start here

| Goal | Entry point |
| --- | --- |
| Get a workspace running | [Local development](#local-development) and [architecture, application boundaries and tests](docs/workspace-architecture.md) |
| Personalize the workspace | [My assistants](docs/custom-agents.md) · [Skills Marketplace](docs/marketplace.md) · [App connections](docs/app-connections.md) |
| Build and export | [Interactive apps and Transform](docs/interactive-studio.md) · [Editing and sharing](docs/studio-sharing.md) |
| Use the product in Arabic | [دليل لورد](docs/lord-workspace.ar.md) · [دليل التطبيقات الاثني عشر](docs/lord-apps.ar.md) |
| Transcribe a clip or dictate a draft | [On-device speech](docs/on-device-speech.md) · [دليل الإملاء](docs/lord-voice-media.ar.md) |
| Test the platform | [Release acceptance, fixtures and live checks](docs/acceptance.md) |
| Understand admission and recovery | [Concurrency and reservations](docs/concurrent-tasks.md) · [Result verification](docs/agent-verification.md) · [Recover a task](docs/recovery.md) |
| Operate or update a live installation | [Deployment and verification](docs/operations.md) |
| Find an API, an engine capability or a troubleshooting guide | [Documentation index](docs/README.md) |

The web app and the Android and iOS wrappers share a single workspace. Lord handles permissions, jobs, files, budgets and result display. OpenClaw owns model sessions and supported tools. OmniRoute resolves the selected inference route. Release pins and live verification are separate checks.

## Lord AI identity and release

The platform, PWA and mobile display names are Lord AI. The launcher artwork uses the supplied orange and sand mark. Both native wrappers target https://lordai.net by default. Android uses `new.ai.lordai.net` and the native Google picker. Check [the mobile release guide](mobile/README.md#lord-ai-android-release) for the package, build, local export bridge, signing and rollout checks. The iOS bundle identifier is unchanged. The brand is applied to shared web screens, including RTL, dark mode, chat, social, billing and admin.

GitHub Actions runs the Node suite, browser journeys and private engine checks. A passing main revision advances release/staging, which the OVH release timer fetches and activates. Mobile changes also trigger Android and iOS build checks. These checks do not publish to app stores.

The domain migration is tracked in [the cutover record](docs/lordai-cutover.md). See [how to verify the web and task-worker versions](docs/release-receipt.md) without opening the server console.

## Historical deployment snapshot

On 10 December 2026, OVH pulled release `09ba991` from `release/staging` with a repository-scoped read-only key. The web service, video worker and release timer were active and enabled at boot. The local health endpoint returned `{"status":"ok"}`. The staging app listens on `127.0.0.1:24417`. The subsequent private AI integration uses the platform’s Chat and Agent routes.

The two-account staging check covered a real R2 upload, processing, publication, partial playback and blocking. [Arabic product status](docs/product-plan.ar.md#تحديث-التنفيذ--١٠-ديسمبر-٢٠٢٦) · [Video acceptance results](integrations/cloudflare/README.md#staging-acceptance--10-december-2026)

## Local development

Use Node 24 with npm. The web server uses built-in Node modules and checked-in client assets. There is no application dependency install step. Install FFmpeg and ffprobe for Social video processing and media tests. Run the following in a clean development checkout with no live credentials.

```sh
node --version
npm test
npm start
```

Open [the local workspace](http://127.0.0.1:4173). In another shell run `curl -fsS http://127.0.0.1:4173/health`. Create a disposable account through the registration form. Try a local Lord Business calculation or a CSV reconciliation. The former stays in the browser and the latter runs on the application server. Neither needs a provider. Use [the acceptance guide](docs/acceptance.md) for test prerequisites and the isolated browser journeys.

The default database is `data/workspace.sqlite`. Set `DB_PATH` for a separate local database. Keep development on loopback. For a different port, set both `PORT` and `APP_ORIGIN` to match the URL opened in the browser. To test admin screens, obtain the immutable ID for your own fixture account from the local database and restart with `PLATFORM_ADMIN_ID` set to that ID. Reuse the same database. No environment file is automatically loaded by `npm start`.

Optional conversation-aware Chat sends a server-side request when CHAT_GATEWAY_URL (the internal completions endpoint), CHAT_GATEWAY_KEY, CHAT_MODEL and a positive CHAT_DAILY_TURNS are configured. The legacy pilot uses counted turns. Live token plans use the shared allowance described under [product configuration](#product-configuration). Both paths deduplicate admitted requests. An ambiguous provider error stays reserved for review; a definitive upstream rejection is not counted and can be retried with the same request ID. The Chat rail can check the last send after a connection loss or refresh without re-dispatching it. The browser receives NDJSON progress (with the existing JSON response retained for other callers). Upstream streaming is off by default; only set CHAT_GATEWAY_STREAM=1 after verifying that the configured gateway supports OpenAI-compatible SSE. CHAT_MAX_OUTPUT_TOKENS defaults to 4096 (accepted range 768–32768); attachment analysis can use a higher configured ceiling while ordinary Chat stays capped at 4096. Optional CHAT_STARTER_OUTPUT_TOKENS, CHAT_PLUS_OUTPUT_TOKENS, CHAT_STUDIO_OUTPUT_TOKENS and CHAT_BUSINESS_OUTPUT_TOKENS can further limit output by plan, and CHAT_TIMEOUT_MS defaults to 90000 (30000–180000). Responses with confirmed length truncation are saved and marked incomplete in Chat. The integration test uses a local stub. Without configuration, prompts are stored as drafts. Agent freeform prompts are drafts until the isolated runtime adapter is enabled. The comparison tool executes on the server. Check the [tenant routing and readiness requirements](docs/workspace-architecture.md#installation-modes) before testing live calls. Payment receipt verification and paid checkout require a payment-provider integration.

## Agent workspace

Type a task and use **Run task** or Ctrl/Cmd + Enter. The result opens in the task window and stays in **My tasks**. **Save draft** remains available. On an unconfigured broker the composer saves drafts, and the two local comparison tools still run. In legacy mode a submitted task uses a count allowance. On a token plan a single task can have several model receipts, including review calls. Creating a draft, downloading an existing result or running a local calculation uses no inference tokens. Files that need a separate image analysis require consent and a metered Chat turn.

With `AGENT_EXTENDED_PROTOCOL=1`, the composer accepts one text attachment up to 24,000 UTF-8 bytes. The browser can also extract text from DOCX, XLSX or PDF. Image or scanned-page processing requires a vision route. Review the extracted text before submitting. [Lord Apps](docs/lord-apps.ar.md) has separate local import and export limits. Bilingual rules applied to the instructions choose a document, table or one-page website. The format indicator allows an override. Text results can be copied, printed through the browser, or downloaded as DOCX or TXT. Tables have a preview and CSV or XLSX export. Websites have a private preview and a ZIP download. Follow-up tasks reference only the chosen completed prompt and result, subject to the broker's 64,000-byte reply limit. Attachments from the parent are not inherited.

To **Reconcile files**, select two comma-separated UTF-8 reports of up to 24,000 bytes each. Review the suggested shared ID and amount columns before submitting. The server groups exact trimmed identifiers and compares the second total against the first using fixed-point arithmetic up to 12 decimal places. It records missing, matching and changed groups, and highlights duplicate keys. Use a single currency. The two selected header names must occur in both files. This feature does not convert currencies, match aliases or infer why a business process caused a difference. It runs locally on the application server without dispatch to an AI model. Only the comparison, column names, original filenames, counts and request digest are retained for this operation.

See [worker rollout and checks](docs/agent-worker-rollout.md) for deployment, recovery and staging verification.

## Visitor experience

English is the fallback. The initial page and language switch honor a signed-in member's saved choice, then a guest choice on that browser, then the browser's supported languages in preference order. Only explicit changes while signed in save a preference to the account. Changes while signed out stay on that browser.

Usernames accept 3–32 ASCII letters, digits, underscores and single internal dots. Case is normalized. Dots are significant, so `sara.ali` and `saraali` are separate usernames. The username is public and the form does not accept email addresses.

The home screen introduces the Super Intelligent Agent in Arabic and English. Visitors can switch between three labeled, locally rendered examples of planning, writing and list comparison. The examples make no model calls. Try this task carries the selected example into an editable workspace after authentication. A compact form below the landing page actions defaults to registration. The same form switches to sign-in in place. Create account and Sign in link directly to `/#signup` and `/#login`. Google is shown first when configured. The administrator controls new username and password registrations independently of existing sign-ins. Authenticated members land in their private workspace. Social and the blog remain accessible to visitors.

## Google sign-in and enrollment

The canonical https://lordai.net origin uses Google through Firebase Authentication. Other origins default to no provider. A direct Google Identity Services deployment can set `GOOGLE_CLIENT_ID`. Allowlist mobile presenters in `GOOGLE_NATIVE_CLIENT_IDS`. With Google configured, new accounts default to Google only. Existing members can sign in with their password and link Google from **Account security** to keep their workspace. The **Administration → Overview → Password registration** switch takes effect immediately and writes an audit event.

See [Google sign-in setup, deployment and tests](docs/google-signin.md) for the web origin, native clients, onboarding behavior and recovery.

## Social and private work

Social supports public threads (up to 12 entries), quote posts, Latest and Discover feeds, and public communities. Only members can post into a community. Video posts accept MP4 with H.264 and optional AAC, up to 16 MiB and 120 seconds. The single-instance pilot allows 64 MiB of video per account and 512 MiB total. A signed PUT sends the source directly from the browser into private Cloudflare R2. A queued video worker validates the file with ffprobe and FFmpeg and stores the normalized playback MP4 in R2. The server checks visibility on each media request. Existing database-backed clips remain readable. New uploads require this platform’s R2 configuration. [Cloudflare bucket, worker and verification steps](integrations/cloudflare/README.md)

Saved chats support search, older messages and document or image inputs. Text extracts are limited to 24,000 UTF-8 bytes. [Temporary text chat](docs/lord-workspace.ar.md#من-المحادثة-لمهمة) keeps the transcript in the tab and excludes saved memory. Metering and upstream retention policies still apply. Message history and file previews require the owner's session. A task can link back to its source conversation. The task list includes a timeline, results and cancellation while queued. Cancelling a queued task can release its reservation. Stopping a running task cannot undo settled calls.

## Member messages, creator earnings and wallets

Open **Social → Inbox** to message another member by username or from their profile. The inbox shows the latest message and unread count. An open conversation synchronizes new messages and read receipts and can load earlier pages. Blocking in either direction prevents further reads and sends between the pair. Private messages are stored on the application server. AI Chat uses separate routes and storage.

Every existing and newly registered member receives an internal wallet. **Wallet → Creator earnings** shows enrollment, qualifying views and credits. Earnings use integer US cents and an append-only journal. The optional demo transfer ledger uses separate units. BNB Smart Chain mainnet (56) and testnet (97) are reserved as separate networks, each with 18 native decimals. A member wallet ID identifies an internal account. Chain deposits, signing, external withdrawals and crypto transfers are future integrations.

### Running a creator period

1. In **Admin → Creator earnings**, enable applications and set minimum public posts and followers. Members apply from their wallets. Approve eligible applicants.
2. Enter the budget for the current UTC calendar month in USD and confirm. It is an internal budget entered by an administrator. Finance must independently reconcile the available revenue. This action records a budget allocation in the ledger.
3. During the funded period, an approved creator can earn a qualifying impression when their post is visible in a signed-in member’s Latest, Discover or Following feed. The viewer needs an active billing-verified Plus, Studio or Business subscription. The client checks for at least 50% visibility for one second. The server checks a short-lived token bound to the post and viewer, entitlement, blocking, creator status and prior views. The same viewer and post count once per month, up to 20 different posts per viewer and creator. DMs, searches, profiles and saved posts do not contribute.
4. After the month ends, review the eligible totals and preview the split. Confirm the preview to credit wallets in one transaction. The allocation is proportional to qualifying views and distributes leftover whole cents deterministically. A period with zero eligible views releases its reserved budget. Repeated settlement cannot create additional earnings. Credits appear in the member wallet. Sending cash to a bank or on-chain requires a separate payout integration.

The platform implements its own published allocation rules. X describes verified Home timeline impressions and several weighting factors without publishing its complete payout formula. [X Creator Revenue Sharing](https://help.x.com/en/using-x/creator-revenue-sharing)

## Product configuration

- Live isolated deployments use one balance per account for chat, images and all agent model calls. The initial daily Starter allowance is 50,000 tokens. The monthly allowances for Plus, Studio and Business are 3,000,000, 10,000,000 and 25,000,000 tokens. Admin → Plans can change each cap, UTC day or calendar month cycle, channel permissions, price, ad exemption and reply ceiling. Admin → Members can set account overrides or an expiring token supplement. [Model accounting](docs/model-accounting.md) covers costs, receipts and reconciliation. Changing the plan does not erase already billed calls within the new window. A manual assignment takes priority until expiry. Switching a plan to legacy mode restores count-based limits. The web-only test server uses those legacy limits.
- The model relay passes the same per-invocation usage to OpenClaw and the signed platform callback. Charge total tokens once, falling back to input plus output. Session reports are separate. Pending calls reserve estimated input and bounded output. Late usage may exceed a reservation, in which case new calls stop when the remaining budget reaches zero. Missing receipts stay unbilled. Review estimates, pending calls, unknown costs and first-response timings in Admin. Do not treat a margin with missing rates or receipts as final profit.
- The web plan request flow is manual and does not charge a card. The native web views display current access and payment history. Prices are USD display values. The subscriptions panel aggregates verified receipts by source for the current UTC month. Access grants alone never count as sales. Set PLATFORM_ADMIN_ID to the immutable ID of a verified existing account (`SELECT id,handle FROM users`). The server checks the role on every administration endpoint.
- Billing adapters post the latest verified snapshot to POST /api/integrations/subscriptions. Configure BILLING_ADAPTER_SECRET (32+ characters) on the server and trusted adapter. Header x-platform-time is Unix seconds and x-platform-signature is a hex HMAC-SHA256 of timestamp, a dot, then the exact raw JSON bytes. Fields are provider (web/apple/google), subscription (external stable ID), user (verified internal owner), revision (monotonically increasing), plan (Plus/Studio/Business), and until (paid-through epoch milliseconds or zero for revoked). An optional settlement has a unique provider transaction id, kind (income or refund), currency (USD), positive integer cents and occurred (epoch milliseconds). Send each settlement on a separate revision and reuse the original id on retry. A configured adapter secret alone does not enable checkout. The adapter must verify the actual provider receipt, map the purchased SKU, reconcile renewals/refunds and persist revisions. Never send this secret to a storefront client. An active admin assignment overrides billing until its expiry.
- For a legacy broker, set AGENT_BROKER_URL and AGENT_BROKER_KEY before submitting drafts. See [live routing](docs/workspace-architecture.md#installation-modes) for isolated owners. The single-instance worker posts version, taskId, workspaceId and prompt to the trusted broker using Bearer auth and Idempotency-Key. Return matching taskId and workspaceId and a plain-text result. Provision a separate OpenClaw trust boundary per customer in the broker. Use internal protected transport. A crash or ambiguous upstream failure requires reconciliation by task ID and never automatically repeats side effects. The included engine pilot is separate from this broker.
- **Admin → Alerts** tracks worker, queue, isolation, resource and request failures. Configure thresholds, acknowledge incidents, and enable device notifications there. See [monitoring](docs/monitor.md) for timings and the separate external check.
- **Admin → Ads** controls web, installed PWA, Android and iOS, including the global switch, per-platform settings, public seller files and rollback. Switching off a platform also stops direct sponsorships on it. GAM is inactive until an operator sets a unit path. Plan exemptions apply on the server. See [seller file routing](docs/ads-activation.md) before publishing on an existing reverse proxy.
- Public Social feeds can show a sponsored link, feed inventory after every 3–20 posts (up to 3 slots per feed), and a desktop sidebar from 1280 px. Web GAM runs in a cross-origin sandbox at https://www.lordai.net/publisher-slot.html with the limited ads tag and no automatic refresh. Keep workspace cookies host-only. The frame requires an eligible parent on https://lordai.net to authorize the exact server-selected unit before loading GPT. Other hosts fail closed except the loopback test pair. An unfilled slot collapses. Use Check ad frame under the web or PWA inventory to verify browser isolation and proxy routing without requesting a Google ad. The test retains a random receipt for up to a minute and does not test fill. Confirm inventory, publisher consent requirements and actual fill with GAM. Direct counters only count first-party sponsorships. For a separate publisher-managed network frame, configure a dedicated HTTPS AD_FRAME_ORIGIN different from APP_ORIGIN and select “Ad network frame” in Admin. Keep third-party code and consent handling on that origin.
- PWA installation requires HTTPS or localhost. Only the offline fallback is cached. To build Android run `gradle assembleDebug -PworkspaceOrigin=https://your-domain.example` from mobile/android with Gradle 8.13, JDK 17 and Android SDK 36. For iOS run `xcodegen generate` from mobile/ios and set WORKSPACE_ORIGIN on the AgentWorkspace scheme. The [mobile setup](mobile/README.md) covers app IDs, consent, test inventory and native banner checks. CI builds a debug APK and unsigned simulator app. Distribution requires signed builds. Set DEMO_WALLET=1 only for nonredeemable demo credits.

## OpenClaw workspace

The [workspace](https://lordai.net/#agent-workspace) uses the existing per-account OpenClaw gateway. The operator console manages plan permissions and reports gateway support. See the [feature map in Arabic](docs/openclaw-features.ar.md) and [acceptance guide](docs/agent-tools.md). Native controls require the matching shared runtime upgrade.

## Shared runtime operations

Open Admin → Operations for the enrollment count, worker acknowledgement, agent backlog and aggregate runtime state. A blank task ceiling lets the worker use the available processors. Independent simple text tasks can overlap for one account up to Starter 1, Plus 2, Studio 3 or Business 4. Browser, file and other shared work retain exclusive access. [Concurrency checks](docs/concurrent-tasks.md) explain capacity limits, reservations and proof of overlap. The worker rotates through waiting owners and keeps a single quota receipt through confirmed capacity deferrals. Pausing dispatch leaves queued work in place. A private login requires explicit user resumption before the agent can continue. An uncertain result needs reconciliation.

The live broker measures host memory, the dedicated rootless cgroup, launch reservations and CPU pressure. Containers retain safety ceilings. The group has one shared memory ceiling. The broker reclaims idle agents before refusing a new start and protects running jobs and private sessions. Open browser requests wait in a session-bound queue while the tab is active. A web restart or 30 seconds without renewal ends a pending browser wait. Agent queue state persists in SQLite.

For a manual maintenance window on a host already using all-account isolation, extract the tested revision of infra, lib, public and server.mjs under a new root-owned directory in /opt/agent-platform. After web promotion, run the staged infra/tenant/live/upgrade-shared.sh with the exact current release SHA using its absolute path. It gates on idle work, compares the web release, snapshots changed runtime files, applies the dedicated resource control and verifies the worker and broker. Keep the recovery directory. Use the staged rollout.mjs with the shared subcommand and tenant UID on an idle host to verify three synthetic desktops, two agent requests and cleanup. Never repeat the initial activation.

## OVH deployment

The platform owns /srv/agent-platform, /etc/agent-platform and /opt/agent-platform. It uses a separate read-only GitHub deploy key, no inbound CI account, a release user and a separate web process user. The host pulls only the release/staging branch approved by CI. The release user may restart the project web and video services. A [supervised external worker](docs/agent-worker-rollout.md) can switch to the verified web revision after draining. It cannot run Docker or alter engine configuration.

1. Inspect memory, disk, load and existing listeners on the intended host. Check that 24417 and 24128 are free. Check available resources for the services you plan to run. The web and video services can use a preinstalled Node 24 binary at `/opt/agent-platform/bin/node`. The release installer uses Docker to obtain Node when this binary is absent. The optional engines require Docker with Compose.
2. As administrator, run infra/prepare-host.sh. Register the printed *public* key as a read-only deploy key on this repository. Keep the private half on the VPS.
3. From the reviewed revision run infra/install-release-service.sh as administrator. Use a tunnel to port 24417 with the same local port, or set APP_ORIGIN before adding a public HTTPS reverse proxy.
4. For the optional engine pilot, run infra/install-engines.sh as administrator. It installs versioned OpenClaw, OmniRoute and Redis with separate state and bounded resources. OmniRoute binds to loopback on 24128. OpenClaw is reachable only inside its private Compose network. The OpenClaw pilot has no browser, external tools or customer access. Provider credentials and multi-tenant connections are configured separately.
5. Verify the web /health endpoint, Compose health and the current release revision. Review running services after a restart. Previous web releases remain available for rollback. Back up the app database and engine state using a consistent snapshot before a schema upgrade.

The server-side release timer polls roughly every two minutes. Check the promoted Git ref and [signed receipt](docs/release-receipt.md) separately. Back out a faulty change with a tested revert on main. The health gate restores the previous release if a new web process fails its check.
