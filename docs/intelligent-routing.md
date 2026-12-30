# Intelligent routing

Lord classifies the current owner instruction locally before the initial quota hold. The chat relay revalidates the same category at dispatch. The agent worker records only the category alongside the existing task and resolves the current policy on each OpenClaw model call. A legacy task without a category keeps the base route. Vision and account pins take precedence. A rule never changes tool permissions, channel, token limits or plan. A disabled target falls back to the authorized base route. Provider failures within a group use OmniRoute's own fallback, without replaying a partially executed tool call.

Admin → AI → Intelligent routing maps a base alias and task to an enabled catalog entry. Select the base to reset. All plans using that base share the mapping. Use separate base aliases when plans need different pools.

## Live membership

OmniRoute 3.8.55 resolves native combo-ref steps in flatten mode on dispatch. The fast chat and summary profiles refer to the Chat catalog. Reasoning, coding, browser, document, structured output and lightweight tool use refer to the Agent catalog. The aliases are stable and contain no selection logic based on a model ID. Adding, replacing or removing members of those source combos requires no changes in Lord. A provider being connected alone does not authorize its entire inventory. Keep QA, paid and restricted credentials outside the eligible sources unless explicitly approved. Empty sources fail closed.

Profiles use the native Auto scorer, with task-specific adjustments to its balanced weights. Availability, connection limits, cooldown, tools, context compatibility, pricing, intent and performance telemetry are evaluated by the installed router. Cold models have less evidence, and a quality score is not a per-task benchmark. A temporary outage should not permanently remove a candidate.

A reviewer is selected from Chat minus Agent by case-insensitive provider/model ID, retaining complete step metadata. Three SQLite triggers on the router combos table refresh this derived list atomically on source edits. When no exclusive entry exists, a live Chat reference allows review without promising independent identity. Different aliases can point to the same upstream model. A disabled Chat channel or account pin can prevent independent review. Keep source catalogs flat and edit the sources rather than the derived groups. Check trigger compatibility on router storage schema upgrades.

## Deployment

Inside the pinned router container use node --input-type=module - with lib/operator-pools.mjs on stdin. For an existing v1 deployment use upgrade once. It checks all nine managed aliases, saves a private pre-upgrade backup in the router volume, then changes just the managed profiles and installs the reviewer projection in one transaction. A repeated upgrade refuses to overwrite a backup. For immediate reversal run rollback before any subsequent catalog edits. For an empty installation use stage instead.

Use the web service identity and environment for node lib/operator-pools.mjs live to verify enabled mappings and run nine synthetic requests. On a fresh install only, enable probes first and registers the mappings if all pass. Probes incur provider usage but never execute returned code or tools. Restore normal base traffic by resetting mappings in Admin.

## Staged admission and repeated tests

Use the [Model Benchmark Lab](benchmark-lab.md) to qualify a new target, re-evaluate members and inspect regressions. The opt-in admission gate and controlled suite share the signed evaluator and rolling request limit described below.

## Scheduled measurements (v3)

After v2 is active, install infra/lord-eval.service and infra/lord-eval.timer in /etc/systemd/system, reload systemd and enable the timer with --now. It streams the current worker into the local router as the container user. Only the existing gateway key is passed by environment name. No external management endpoint or user conversations are involved.

The job scans flat source combos on idle ticks (~30 seconds) and between requests. The initial rolling limit is 450 per 24 hours, with a 12.5s pause per worker. The lab policy controls both, and probes require [free-only authorization](benchmark-lab.md). A model and connection policy shared across sources is tested once per category. Initial work precedes scheduled refreshes. A second sample is due after one day, then at the configured interval, initially seven days. Transport failures retry after one hour and then a day. They never count as wrong answers. Identities are requested routes with router model metadata checks, not attestations from upstream providers.

A correct result scores one, a wrong result zero. SQL gets fractional credit over six fixture snapshots. Simple chat also rewards speed. The last three grades inside the configured freshness window count. The initial window is 15 days. A single leader is first in the native Auto rung order with other candidates retained for fallback. Near-ties within the configured margin, initially three points, form a balanced Auto pool. With insufficient evidence, equal scores or all failures, normal Auto remains. Source changes immediately reset projections while waiting for the next scan. Review still prefers exclusive members. Recheck the schema and header semantics on engine upgrades.

Operator inspection uses journalctl -u lord-eval and the private lord_eval table (hashed target, kind, grade and timing history, status, next due). No response bodies are stored by the job. To pause, stop and disable the timer and allow the active job to finish. For rollback reset task mappings to the base routes via Admin before changing managed aliases. These synthetic checks measure narrow skills, not end-to-end OpenClaw runs or full repository engineering.

## Adaptive OpenClaw teams

The queue evaluates a new standalone text job once at claim time. The internal levels are simple (one agent), advanced (one agent plus verification), complex (one specialist and a synthesizing lead), extended (two or three specialists and a lead). A simple job can still require verification after generation. Mixed roles require distinct independent clauses. A manual team, a specialist, a file, a continuation, a connected source or a sensitive action never gets an extra team. A request for a single agent wins. This is a conservative bilingual heuristic, not a general semantic planner.

The worker checks live isolated protocol v4 capabilities, CPU pressure, ownership, role grants, metering and remaining quota. It budgets 8192 per child, 16384 for synthesis and 16384 headroom for verification. No blanket charge or guaranteed reservation is made. The relay meters actual calls, restricts tools, and enforces per-role caps. It uses signed child tickets for coding or reasoning routes. Native child dispatch and fallback handling remain in the existing broker. The lead treats returned notes as data. Normal result verification remains mandatory for teams.

Evaluation repairs requeue previously unanswered probes once on upgrade. A stable service-only identifier is learned on a specific provider requirement. Every retry still takes a quota slot. The 175-second request deadline fits inside the 200-second lease and 300-second service with a 95-second admission window. An account-specific 404 is not a wrong answer. Never substitute another model for its grade.

## Execution modes and range estimates

Balanced uses the normal team planner. Fast keeps a single lead and limits short responses. Deep keeps a single lead with review. Max can dispatch the existing team, prefers reasoning for generic work and requests additional checks. Role grants, quota, required checks and the external-effect journal apply to all four modes. A saved mode is bound to the original task and its idempotency key.

The composer computes a token range locally from task shape, byte length, attachments and review/team overhead. Initial ranges are heuristics. After five similar completed tasks it blends in metered totals for the same owner, shape and mode from the last 80 completions within 30 days. The separate single-call estimate covers the text brief. Neither estimate reserves tokens.

## Field evidence

The private Admin AI panel separates short scheduled benchmarks from observed calls. The latter covers the latest 20,000 attributed calls within 14 days. Streaming time starts at the router request. Only validated backend headers, counters, timings and internal ledger references enter the observation store. Cache hits and unidentified responses are excluded. Tool confirmation needs matching explicit receipts. Success means the chat delivered or the lead completed the job. First-pass accuracy requires a verification verdict and excludes repaired answers from the numerator. Whole-job price includes reviews and child calls and is omitted when any ledger line lacks a price. Fallback hops are attributed to the serving response, without guessing which provider failed.

Only the model digest, matching task kind and a bounded score adjustment flow back to the evaluator. Each adjusted rate needs at least five samples. Below 80% reliability, first-pass accuracy or completion, reduce the score by up to 8 points for one account or 25 points with multiple accounts. A provider can recover as observations age out. The active source catalog and synthetic evidence still gate ranking. No provider is removed by this adjustment. The dashboard can show missing values for providers that omit headers or use buffered responses.

Some streaming providers omit model headers. The authenticated evaluator returns a bounded 30-minute window of measurement counters and digests of the relay's opaque affinity keys. It never reads request or response bodies. Session evidence must match the route and request window. A native call record must match the route, exact input and output counts, and settlement time uniquely in both directions. Contradictory candidates are skipped. Missing headers keep observations pending. Estimates reconciled only from token counters, settlement time and latency are marked provisional and cannot penalize a model. Reconciliation does not update user charges.

## First step and user balance

The preflight range forecasts metered usage. Admission still requires temporary headroom for the actual OpenClaw envelope and some output. A standalone arithmetic expression can omit browser schemas. A second clause, a pending tool, or an approved action retains the normal permission path.

Only an initial, tool-free simple turn without attachments or a prior result can use the calibrated input estimate. Inspect the same account and route's latest 40 agent calls within 24 hours. Require five distinct settled jobs, zero tool bytes, one request and one response each, input counts within 10%, and a comparable current request. The input estimate keeps at least 85% of the signed byte estimate and at least the maximum observed input plus 25% and the new brief in bytes, unless the byte estimate itself is smaller. Missing evidence keeps the original estimate. The atomic balance check, output limit and charge for actual usage are unchanged.
