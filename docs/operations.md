# Operations and verification

Start with [the acceptance matrix](acceptance.md), [installation modes](workspace-architecture.md#installation-modes), [model accounting](model-accounting.md) and [recovery decisions](recovery.md). Verify the promoted commit against both serving processes and the interface manifest. An Android web-client signal indicates a loaded page. For the installed package and store track use [mobile release checks](../mobile/README.md#lord-ai-android-release).

## Release tracks

The stable runtime targets are [OpenClaw 2026.12.17](https://github.com/openclaw/openclaw/releases/tag/v2026.12.17) and [OmniRoute 3.8.55](https://github.com/cheaper-inference/OmniRoute/releases/tag/v3.8.55). Verify the latest stable tags against their publishers before changing pins. A release branch can precede a stable tag. The admin method inventory still uses the 2026.12.6 wire index v1 for compatibility. It is a subset reference, not a runtime version check.

| Stage | Evidence | Recovery |
| --- | --- | --- |
| Review | Workspace checks run tests, browser journeys, and the private engines. Infrastructure changes also exercise a disposable host, tenant and viewer. Mobile paths build Android and iOS separately. | Read failed steps. Reproduce deterministic failures. Retry an isolated timeout without weakening assertions. |
| Main | A successful promotion job moves the tested main revision into release/staging. Check the actual promoted revision if main advanced. | Keep the prior revision active while checks are pending. |
| Web and worker | In Work tools → Workspace → Workspace version compare the two build prefixes with the promoted revision. The worker waits for an idle boundary. | Inspect the [release receipt](release-receipt.md), web and worker services. Never replay an ambiguous paid turn to prove deployment. |
| Runtime | The OVH timer compares the staged revision with current before launching the reviewed shared upgrade. It checks image tags, host space and idle state, snapshots the old deployment and verifies the running services. | A busy or changing host can defer the update. Inspect the engine-sync journal and preserved recovery directory if the deployment rolls back. A failed revision is quarantined. |
| Authenticated test | In Workspace run Check my workspace. Read the gateway build. In Admin compare active aliases and actual ledger rows, check Talk, then use a private synthetic task. | A live web build alone cannot prove gateway or provider health. Check the router separately on the host. |
| Mobile | Check the Android and iOS workflow jobs and test downloads with each wrapper. | Build artifacts and store publication have independent approvals and credentials. |

For a stable upgrade, keep the OpenClaw pin identical in [Compose](../infra/compose.yml), [the tenant Dockerfile](../infra/tenant/Dockerfile), [runtime tag](../infra/tenant/docker.mjs), staging helpers, CI and their test fixtures. Run the complete host trial. The installed controller accepts reviewed image template changes only. Do not bypass the host review by editing a local template during deployment.

### Speech model delivery

For the [optional local speech modes](on-device-speech.md), allocate about 255 MB on disk for both model sizes and shared runtime files. Keep the cache beside the web database out of backups. Test a cold download, a warm run, an aborted run and a private draft in a supported browser. The release receipt covers the two client entry points. A successful receipt alone cannot establish network access to the model hosts, microphone access or word accuracy.

### Standalone admin storage

A running admin OpenClaw container can use the original named volume or the single private bind from `/opt/agent-platform/engines/claw-admin` to `/home/node/.openclaw`. The host controller validates the actual mount, its parents and the resolved Compose declaration before upgrading. A changed path, nested bind, writable ancestor or symlink stops deployment. Other bind mounts are unsupported. Docker and Compose must agree after recreation too. The admin directory stays in place. The protected backup covers the stopped service and failed migrations are kept separately during recovery.

This controller is intentionally host-owned. Review and test changes to `infra/engine-sync/images.py`, verify the reviewed digest on the host, keep the previous file and install the matching revision atomically in the controller directory. A web deploy alone cannot update it. Let the normal idle and recovery checks run. Verify both the admin container and a fresh member gateway.

## Cost and latency

- In the admin AI report select the UTC month and compare the current chat and agent aliases with signed use. An overlap can reflect a changed rule or a specific account override. Separate aliases can still select the same upstream provider. Verify membership, order, weights and provider health in the private router.
- A fresh untouched catalog can align the agent route only when both chat and agent aliases are visible on the active key. Existing administrator edits, overrides and disabled providers remain intact.
- The estimator uses the latest 24 valid input and output pairs in 30 days for the same owner, channel and route. Each pair is projected for the current UTF-8 byte count, planned calls and reply cap. Nearest-rank median and p90 describe the projected totals. Small samples are flagged. With no history the UI shows a starting estimate and omits p90.
- Configured cents per million tokens take priority, including explicit zero. Without a complete tariff, use the median blended cost per token from positive relay nano-USD amounts matched by work ID in the same sample. Missing telemetry leaves the price unavailable. The optional token target stays in the browser. Estimates neither reserve credit nor change admission or settlement. Ledger costs remain integer microdollars.
- Distinguish queue wait, worker start to first reservation, gateway text, first web output and complete response. Report medians, p95 and sample counts. Compare prepared and cold requests separately. Never sum overlapping stage percentiles.
- The live broker allows 84 seconds from initial preflight for an isolated gateway to reach core readiness. This is a failure deadline. A ready gateway accepts work immediately. The Docker image check remains active, with a 30-second startup interval when both API versions support it. After successful use, a plain workspace can stay warm for ten minutes while a spare launch still fits. Extra network grants and unused prewarms retain their five-minute idle timeout. Private viewer deadlines are unchanged.
- For a test blocked by quota, open the authorized account in Admin → Members. Set **Extra tokens until reset** to the additional amount, review the resulting total and save. This value replaces the current supplement, expires at the next UTC plan boundary, and leaves the recurring cap, channel access and existing reservations in place. Enter zero to remove it early. Re-read the balance, resume the same attempt if safe and verify a single receipt. Never change a customer plan or purchase credit to clear a fixture.
- For suspected login loss compare the device family, cookie lifetime, server expiry and OAuth callback origin. Check the WebView cookie store across process restarts. Sign out the other devices only on the account owner's instruction.

### Reading the relay and cold-start reports

Open **Admin → AI & costs → OmniRoute performance by channel**. Each Chat, Agent or Vision group covers signed result callbacks with a matching ledger entry in the selected UTC month. Older relays, failed dispatches and calls without a settled receipt can leave gaps. The tables show sample counts and nearest-rank P50 and P95. A dash means no measurement.

| Metric | Measurement boundary |
|---|---|
| Relay queue | Time from a validated request entering the model relay queue until admission |
| Policy and request setup | Permission checks, reservation and preparation of the filtered request before dispatch |
| Response headers | Time from dispatch until OmniRoute returns headers |
| First output or tool fragment | Time from dispatch until the first nonblank text or tool fragment. A non-streaming response is measured after the full JSON body is read. For visible text, use the separate chat timing panel. |
| Router completion | Time from dispatch through reading and parsing the response, excluding any subsequent human approval |
| Tool definitions sent | UTF-8 bytes of the permitted tool definitions after filtering, or zero when omitted |

All three response timings share a starting point. A combo signal counts a trace header or a reported multi-route strategy. Its absence leaves the route undecided. Compare the reported numeric router builds with the expected rollout and check the private router for the actual selected provider.

The optional OmniRoute estimate totals only positive reported prices for the sample count shown. The relay stores integer nanodollars separately in `relay_timings.nanoUSD`. These estimates never change token charges, ledger prices or margin. A missing estimate stays unknown. The internal work reference is unique and follows deletion of its ledger row. Only bounded measurements, a combo flag and a validated numeric version accompany that reference. The report omits identifiers, request and response content, provider traces and headers. A telemetry write failure leaves the settlement and job state alone.

**Workspace cold starts** uses the broker's latest 64 live launch attempts since restart, independent of the month filter. Check ready and failed counts first. Stage durations cover successful starts only, from preflight through storage, network, container, verification and OpenClaw readiness. If the panel is empty, check broker availability and the host's `lord-runtime-cold` log before inferring a startup time. This report reads existing measurements without waking a workspace.

## Smoke test checklist

1. Complete a fresh chat, then a follow-up that needs the first answer. Record input, output, time to first visible text and completion.
2. Run a tool-free agent task and inspect its timeline. Compare the last chat and agent receipts using the workspace check. Test a role-specific task in a second fixture account and verify cross-account reads fail.
3. Retrieve independent sources, fetch one selected passage and use two pages of a synthetic PDF. Check that reference numbers, dates and pages correspond to the evidence. Test an unavailable search provider separately.
4. Use two specialist roles plus the lead. Verify one receipt per completed role. Stop one branch in a fixture and confirm completed work survives resume.
5. Inspect a guide, test an unapproved release, revoke a test guide and verify a subsequent run is denied. Run each approval in a disposable Lobster workflow. Test ACP and Python separately.
6. Save a private note, edit, disable and delete it. Save an editable draft, verify download, then check a stale revision and another account are rejected.
7. Share only synthetic text. Open the generated link on the public origin as a guest. Check that `/api/shared-result` stays on the application host with no redirect and sends the key only in a same-origin POST body to `/api/public-result`. Browser cookies for the front proxy can travel normally. The route must omit account lookup and never issue a session. A proxy refusal should offer a retry, while a revoked link should show unavailable. Confirm no account or conversation appears. Revoke the link and verify the guest loses access. Leave real customer results private. Retire any earlier `/result` links and issue replacements from Studio. The legacy proxy can redirect those old paths to the blog.
8. For Talk, distinguish a service connection from microphone, speech recognition, inference and playback. Test images, video, linked services and native device handoffs only with configured test accounts and appropriate credits.

## Repeatable acceptance on a private account

1. Record the web, worker, tenant and router versions independently. Verify the selected plan has distinct chat and agent aliases. A selected alias does not prove which upstream model a provider ultimately used.
2. With the workspace asleep, time a short chat until first visible text and completion. Repeat the same prompt three times in new threads. Label the cold run separately. Check the policy, queue, headers, first content and completion readings in Admin. These are overlapping intervals measured from different start points. Do not sum them.
3. On a clean, unscoped account, open the Talk connection check. Opening the provider must not recreate the workspace, grant the microphone or start a paid media job. Compare the cold-boot counter before and after. Then test speech recognition on a physical device with permission.
4. Submit the same arithmetic task with “without tools” as its own instruction. Repeat with “اختبار حسابي بدون أي أدوات.” as the opening sentence. Check that each agent receipt has zero forwarded tool bytes, a distinct agent route and a single settlement. Repeat with an approved browser read on a public URL. Review and reject an action, then verify that it did not run.
5. Run the [team acceptance steps](parallel-team.ar.md), record separate participant durations and confirm the leader uses only successful, included replies. For research, verify the original page, publication year and PDF page against a cited passage. A preview or URL alone does not establish a factual claim.
6. Test a private [Studio snapshot](studio-sharing.md) in a signed-out browser. Revoke it and confirm the same URL is no longer readable. Revoke a second device at the account screen and confirm it cannot refresh data.
7. End a paid trial before changing production defaults. Keep operator credits distinct from provider funds and member plans. Never put account tokens, draft contents, signing keys or raw inference headers in a public report.

## Personal workspace checks

Before rolling out a permission change, compare the web and worker revisions. The account tables for assistants, their runs and skill ratings are additive. Retain them on rollback. A worker that predates the assistant policy must not receive pending assistant tasks. Drain or pause work and verify matching builds before resuming. Preserve the connection key and check readiness and live consent separately for each [app connection](app-connections.md). Verify which voice engines are actually available with the [Transform checks](interactive-studio.md). Follow the [release matrix](acceptance.md#personal-workspace-acceptance) before describing a provider as tested.

## Runtime settings

The zero-grant tenant loads the device speech adapter with the existing dialog role. Its internal delegation role can start only the listed specialists. Host-specific browsing, repository reads and search retain dedicated scopes. The ordinary chat role receives no tool catalog. Explicit skill selection reads reviewed material on demand. Routine turns skip repeated bootstrap context and omit automatic skill listings. Check [the setup](../infra/tenant/live/network.mjs) against the pinned release before changing any constraints.

The model relay requests no additional router memory, caching or logging and generates an opaque affinity tag for a given owner, channel, session and route. The router decides which headers it supports. Never treat a header request as a retention guarantee. Aggregate reports use confirmed observations only. Review native and independent session delivery separately during rollout.

### Testing concurrent gateways

Follow the [independent-task procedure](concurrent-tasks.md) for effective plan limits, memory gates, reservation amounts, provider evidence and cleanup. Record synthetic gateway overlap, running job width and charged model overlap separately.

Use Admin → Operations → Run capacity test while the queue is empty. The web process checks the operator, policy, worker, idle queue and live broker. The broker starts at most four disposable text gateways, bounded by the worker ceiling and verified memory. It never evicts another workspace to fit a test. Each environment has a fresh identity and a closed peer with a fixed answer. Neither the relay nor egress sockets are attached to that peer. Only the runtime can select this path.

After sequential startup, all ready gateways receive a turn together. Overlap runs from the last request start to the first completion. Counts, durations and available host memory are kept until the next test or broker restart. The test excludes its own startup samples from normal latency reports. Cleanup precedes final status and a five-minute cooldown. A limited result can still show measured overlap for fewer than four gateways. This test does not establish upstream throughput, billing accuracy or permission to exceed the user's plan.

The disposable host test separately submits two independent Plus tasks through the web and worker. Its local provider waits for both distinct requests before replying. Verify distinct output, the token receipt for each turn, zero remaining holds and denial of cross-account access.

Use **Compare startup times** for the primary, zero-grant profile. Four fresh environments run in order of previous, current, current and previous. The previous profile recreates the pre-125 generated settings for the pinned binary. Both profiles load browser, memory, dialog and speech with no user volumes, no upstream sockets and no model requests. The measurement begins before runtime admission and ends at the normal readiness gate. Each cleanup completes before the next launch. A partial run never shows an average. The check shares the idle, CPU, RAM and five-minute cooldown guards with the concurrency test.

Treat the two pairs as an engineering check. Measure time to first text, model latency and any effect of real user files separately on an authorized account. The benchmark does not alter the live configuration or restore an older OpenClaw binary.
