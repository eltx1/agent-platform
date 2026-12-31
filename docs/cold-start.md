# Diagnosing a slow workspace launch

The reported 44 s wake and 76 s permission switch are elapsed observations. Neither measurement identifies which component used those seconds. The 32 s difference alone is insufficient to charge the old container, OpenClaw, the router or the model. The following changes target costs reproduced before any model request.

## Client preparation

The [client preparation rules](../public/workspace-preparation.js) share a ready zero-grant workspace between the same account's Agent and new Chat. Existing threads and skipped attempts cannot transfer readiness across modes. Private-browser actions and capability-scoped research invalidate the old readiness hint. The first eligible page is the signed-in root or `#agent`. Hidden pages and unrelated navigation should not trigger speculative work.

After a transient deferral the client may retry preparation once with jitter. The delay is roughly 2.5–4.5 seconds while composing and 8–12 seconds for speculative preparation. Recheck visibility, owner, scope and work already underway. Preparation never submits a paid model request. For latency testing measure time from user action to first visible text separately from readiness, provider completion and result verification. Use the [idle-host comparison](operations.md#testing-concurrent-gateways) for matched startup profiles.

Studio starts the same private preparation when a member expands the Python editor's ACP panel or focuses an eligible coding, skill, workflow, specialist or tool-free assistant brief. The task history also prepares on follow-up focus. Running isolated Python, editing assistant files and selecting an external search tool do not trigger this hint. A specialist or follow-up draft with an HTTPS link skips it. Data Saver and a known zero balance suppress these dialog hints. The ordinary hint sends the mode, null thread and random preparation ID. This hint carries no code, drafts, files, external queries or output. A deferred dialog request can retry only while its associated control is active and visible. The reviewed research flow keeps its separate ticket checks.

The broker checks the actual grant set again at dispatch. It can join a matching startup or retire an incompatible speculative launch. Opening the ACP panel does not start an ACP process or session. Those still start on submission, so panel dwell time can hide some gateway startup while ACP initialization can still contribute to latency.

## Recovering spare capacity

A live broker can refuse a dispatch before it starts and release capacity later without completing a queued job. Examples include closing an idle workspace or ending a private session. For older waits the worker can recheck the entire backlog with one additional capacity read every five seconds. An early claim requires both an explicit `not-started` capacity refusal and a fresh, shared native broker reporting spare memory, measured CPU headroom, permission to start and no launch or drain in progress.

The ordinary wait is 30 seconds for older jobs and 10 seconds for parallel lanes. The early path can admit eligible work after five seconds. Maintenance, privacy, missing measurements and ambiguous dispatch responses keep their prior handling. The broker still authorizes admission under its own lock. This changes the queue interval only. Measure live queue and inference percentiles separately after deployment.

## Reading a completed task

The member view separates the most recent attempt into non-overlapping intervals. Queue ends when a worker claims the task. Preparation runs from claim to broker dispatch. Before model admission runs from dispatch to the first accepted relay policy request. This includes any remaining workspace startup, agent setup and waits before that request. Execution then runs until the broker result, including any additional model or tool turns. Checks run from the result to the end of verification. Missing admissions leave a single broker round trip. Recovery from a saved reply may have no dispatch measurement.

When one admission matches one settled agent call for this owner and attempt, the second line shows model request duration and any first output reading at the relay. Both begin at upstream dispatch and fall within execution. A buffered reply can have almost identical first and complete times. Neither measures when text appeared on the member's screen. Multi-call and ambiguous attempts omit this line. The admin report keeps cumulative queue-to-admission timing and adds the separate dispatch-to-admission interval.

Run the local fixture checks with Node 24 and Playwright. The browser tests use synthetic transports, so they verify request order and privacy without estimating production savings.

```sh
node --test test/agent-runs.test.mjs test/lord-workspace.test.mjs test/router-timing.test.mjs test/workspace-preparation.test.mjs
python3 test/lobster_browser.py
python3 test/custom_agents_browser.py
```

## Where time goes

1. The broker can join compatible speculative work. A live workspace can serve the same grants without relaunch. On changed grants the broker retires the tenant and its forwarding peer while holding the owner lock. The browser has a bounded profile flush and Docker gives the process a graceful stop window. The two independent, label-filtered inventory calls for the network and peer now overlap. Removal still happens in order.
2. Capacity admission can evict a different idle workspace. No live job or connected private viewer is evicted for a warmup.
3. After checks on the store, volumes, network, container and limits, the broker polls OpenClaw core readiness. A new bridge, credential and configuration keep one grant from inheriting another. A container started after idle still needs to load the gateway. The existing 84 s launch deadline starts at preflight. It is a ceiling, not a delay.
4. Only after readiness can a model request from that launch reach the relay. Examine the relay's queue, policy, response headers, first visible text and completion times for that request. The last three use the same origin. Their sum is meaningless. A large interval before headers spans upstream routing, network and provider work. Use private router and provider timings to distinguish them. Compare browser submit-to-first-render with the server timeline separately.

## What changed in OpenClaw configuration

OpenClaw 2026.12.17 was rewriting the generated configuration at startup. Its migration log reported the retired per-agent default, implicit surface ownership and an implicit addition of Skill Workshop to restricted plugin lists. Each launch creates a new working copy, so this compatibility work could recur.

The generator now emits the pinned release's current configuration semantics. Multi-agent rosters assign system tasks, credential inheritance and Talk to the same platform agent as the old automatic migration. Single-agent workspaces retain their sole owner. The managed policy uses current skill and model configuration semantics. This affects new disposable config files only. Database validation, state upgrades and recovery continue to run. Recheck these fields on each engine upgrade.

Browser grants load the browser and memory plugins. A fetch grant keeps memory and the built-in web_fetch tool. Search and paid X retain their required dedicated providers. Tool permissions and allowed hostnames remain separate checks. There is no shared runtime, writable code cache, permission union or extension of idle leases.

## Reading the admin report

Use the workspace cold starts section and the broker's bounded `lord-runtime-cold` samples. The report has the latest 64 attempts since broker restart. The duration summaries include successful attempts only. Warm reuse produces no new cold sample.

| Field | Interpretation |
| --- | --- |
| `retire_ms` | Shutdown for this owner immediately before launch. Absent when there was no old entry. |
| `scope_change_ms` | That same shutdown duration for changed grants only. A subset of `retire_ms`. |
| `admission_ms` | Capacity checks and idle evictions in the pool. |
| `launch_ms` | Preflight through core readiness, equivalent to the previous total. |
| `total_ms` | Sum of previous retirement if present, admission and launch. |

The launch breakdown remains preflight, volumes, network, container, verification and gateway. Gateway initialization starts during container launch, so the gateway field measures residual wait. Failed admission before driver startup, joining an existing preparation, model work, team retry delays and client rendering are outside this sample. Compare distributions rather than summing medians. Logs contain durations and readiness only.

## Reproduce a local comparison

On a disposable machine use the trusted unpacked OpenClaw package at 2026.12.17 with Node 24. Use a CPU affinity matching your test host. Run from the repository root.

```sh
node --test test/tenant-cold-start.test.mjs test/native-startup.test.mjs test/tenant-guards.test.mjs
node test/tenant-boot-profile.mjs /path/to/node_modules/openclaw 3
```

The opt-in probe starts one loopback gateway at a time. It alternates order between the previous and current browser-grant configs, uses fresh temporary state and synthetic credentials, and stops at the same readiness predicate as the broker. It enables startup traces only in this fixture and emits selected metrics. No browser page, model call, Docker lifecycle, remote provider or user session is involved.

On Node 24.24.0 with CPU affinity limited to two cores, three paired runs produced these timings in milliseconds. Other jobs shared the host.

| Run | Previous readiness | Current readiness | Previous CLI bootstrap | Current CLI bootstrap |
| --- | ---: | ---: | ---: | ---: |
| 1 | 24,166 | 17,896 | 11,199 | 5,008 |
| 2 | 24,107 | 17,366 | 11,544 | 3,531 |
| 3 | 21,709 | 23,042 | 7,786 | 4,541 |
| Median | 24,107 | 17,896 | 11,199 | 4,541 |

The median readiness time fell by 25.8%. One pair was slower overall. CLI bootstrap decreased in all three. The startup trace showed 17 plugins loaded previously and two now, with zero observed load failures. The compatibility config rewrite ran in all three legacy launches and none of the current launches. The small sample gives no production p95 or guarantee.

A separate gateway check with a local synthetic provider returned HTTP 200 for openclaw/platform and offered browser and session_status only. A fetch check reached URL validation and rejected a malformed URL. No public page or real provider was used. The local environment denied Unix sockets, so the full network peer and Talk integration still need host validation.

## Rollout verification

Run cold, warm, idle-expired and changed-grant cases on the same isolated test account and host. Compare a plain task, a host-scoped page read and a return to the plain task. Confirm same-scope reuse, grant revocation, local speech, native skill listing, memory reads, tool access and private handoff. Record success and failure counts alongside median and p95 from enough samples under similar host load. Never lower the readiness threshold, replay paid actions or recycle a privileged runtime to improve a measurement.

References include [OpenClaw multi-agent routing](https://docs.openclaw.ai/concepts/multi-agent) and [gateway startup diagnostics](https://docs.openclaw.ai/cli/gateway/restart-and-supervision).

## December 21 baseline before the change

The admin dashboard reported 5 successful cold starts, a median of 46.678 s overall and 44.461 s waiting for OpenClaw readiness. Median network setup was 1.495 s. Separately, 35 agent relay samples had a 0 ms median queue, 35 ms policy time, 1.897 s to first output and 2.433 s to completion. The 95th percentile for completion was 4.880 s. These windows have different sample counts and cannot be paired by rank.

The long team trial spent about 30 s in the first attempt, 31 s awaiting manual resumption and 14 s in the resumed attempt. The first three relay completions took 2.765, 2.856 and 3.195 s respectively and did not hit the reply cap. Three further receipts followed resumption. The next team trial completed in about 11 s with four receipts and no pause. Receipt verification now emits a reason at the boundary described in the [team guide](parallel-team.ar.md). Historical rows do not record enough detail to assign a specific rejected field retroactively.

When the workspace is visible, task mode and new text chats can prepare after 260 ms. A new conversation shares its unprivileged launch with Talk. Opening a saved thread keeps the 1.4 s window for a microphone tap because a legacy Talk session can require a different grant. Selecting team roles and focusing the brief share the same preparation. No text is sent until submission. Measure from submission as well as from entry to avoid attributing work hidden by preparation to faster inference.

## Page extraction comparison

The same isolated probe with `configFor(token,[],undefined,'fetch')` in place of the browser grant gave these additional pairs. The old configuration loaded 17 plugins and rewrote the config in all three launches. The new configuration loaded one plugin and never rewrote the config. There were no plugin loading errors.

| Run | Previous readiness in ms | Current readiness in ms |
| --- | ---: | ---: |
| 1 | 25,186 | 16,647 |
| 2 | 19,557 | 16,990 |
| 3 | 18,808 | 16,282 |
| Median | 19,557 | 16,647 |

The median fell by 14.9%. The probe stops at readiness, so these figures exclude page retrieval, shutdown of an existing sandbox and user-facing request time.


## Current isolated checks

The one speculative cold-launch slot protects ongoing work. During an unrelated launch, a returning owner can still refresh an idle gateway that has no extra grants. Paused, locked, expired and privileged environments cannot be refreshed this way. No new container is started for this check.

The disposable GitHub tenant test runs `test/boot-profile.mjs` with synthetic identities, no tenant volumes and no external network. Compare `COLD-READY` for the pre-migration baseline and the two launches using the pinned release’s current configuration. All three runs have the same launch flags and 2560 MiB memory ceiling. The probe rejects another migration of the generated file. No user state migration is suppressed. `COLD-MIB` reports the V8 probe limit and current and peak container memory. A single sequential comparison may favor later launches because of the filesystem cache.

New Chat and Agent share an outstanding zero-grant preparation for the same person and browser session. A saved thread must match exactly. Only a successful normal turn qualifies for a ten-minute idle window. Two successful turns qualify the two most recently used gateways for up to twenty minutes if the shared group is measured and another start fits. Viewer, privileged and unused speculative sessions keep their original lifetimes. CPU pressure, eviction and expiry still apply.

For the second task, compare `PAIR-READY` and `PAIR-BOOT-MEMORY` for the previous and current scoped text configuration beside the same full primary gateway. These measurements precede the synthetic model turn. The new disposable text configuration has a single platform role, no tools, no plugins, no automatic workspace instructions and no skill catalog. The test checks for an actual OpenClaw reply through the loopback fixture and then verifies that both resident gateways retain their own files. Older account chat threads keep the native memory plugin. Current ordinary chats retain the full primary gateway.

## Eligible worker restart and composer contention

The live external worker probes a ready backlog on startup without waiting for its first polling interval. It retains the regular single in-flight guard, capacity probe, pause policy and transactional eligibility check. Repeated renders of the same composer keep the first scheduled launch while updating the eligibility callback. A changed mode, thread or loss of eligibility cancels that launch. Neither enhancement predicts a production latency percentile. Compare the recorded queue, dispatch, execution and verification durations for the same workload before and after deployment.
