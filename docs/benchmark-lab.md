# Model Benchmark Lab · 36

## What the lab answers

The existing [routing measurements](intelligent-routing.md) compare members after admission. Their small probes cannot supply an operational readiness decision for a new candidate. The lab adds an operator-controlled qualification path. The plan is to isolate the target, grade a versioned suite twice or three times, expose missing evidence explicitly and check eligibility again when a member joins a production combo.

The design follows [evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices) for task-specific criteria and repeatable checks. [OpenClaw sub-agent behavior](https://docs.openclaw.ai/tools/subagents) informs the separation of parent and child context. The database gate uses [SQLite triggers](https://www.sqlite.org/lang_createtrigger.html) and coding tests run through [Node SQLite](https://nodejs.org/api/sqlite.html) in a separate in-memory database.

## Operator flow

1. In **Admin → AI & costs → Model Benchmark Lab**, select an existing Chat or Agent member. Choose two or three rounds. Review the potential provider charges before pressing **Test & Evaluate**. This submits a request to the signed evaluator queue. It uses synthetic data and does not spend a member's credits.
2. To qualify a new model, create a separate flat **lord-lab** pool in OmniRoute. Stage only permitted candidate model steps with their connection settings. Keep this pool out of customer routes. A new provider connection alone authorizes zero lab requests.
3. Automatic staging and the admission gate start **off**. To opt in, choose **Enable automatic checks and admission gate** and confirm. On the next signed sync, the service schedules two rounds for new staged targets outside the active pools. A staged model already used on one channel can be rechecked manually. The admission rule applies when the signed heartbeat confirms activation and the staging pool exists. A missing pool or a paused policy disables the gate. Refresh to verify the effective policy.
4. **Refresh** displays the latest signed snapshot. Provider runs execute in the background. The table includes measured speed, repeated grades, missing samples, failure codes and provider cost coverage. **Stop test** takes effect on a subsequent sync. The current batch may finish before that sync. Stopping a run never retries a customer action.
5. Inspect the verdict, actual fields, price coverage, score delta and selected account policy. Qualified additions remain manual. Preserve the exact model, provider and connection bindings used in staging. Source updates admitting a new target in **chat** or **agent** require a current grant for that channel. Existing members can be retained or removed. A failing retest invalidates that candidate's later admissions. Production membership is unchanged by a grade.
6. To roll back automatic qualification, pause the gate, wait for the effective policy to change and check the queue. If the signed worker is unavailable, an authorized OmniRoute operator can remove the dedicated staging combo to disable the gate. Removing staging alone does not edit Chat or Agent. Pause the requested policy before recreating the staging pool.

## Suite and interpretation

| Check | Passing evidence |
| --- | --- |
| Arabic | Correct ordering question in Arabic |
| Egyptian Arabic | Correct changed quantity in a follow-up, natural requested phrase and one accurate EGP total |
| Reasoning | Exact combinatorial count with role and pairing constraints |
| Multiple sites | Read both temporary HTTP sites and compare delivered prices |
| Tabs | List, select and read the designated tab in order |
| Invoice | Read the invoice and CSV, exclude pending and unrelated payments |
| Coding | Generate a restricted SQL statement and run it against six unseen fixture snapshots |
| JSON | Produce exactly the requested keys, types and values |
| Tools | Invoke the permitted inventory tool and return the correct quantity |
| Multi-step | Pass the returned batch to a second tool and calculate the order total |
| Delegation | Invoke a separate context on the same pinned target, then use its verified result |
| Recovery | Reserve once and retry only the failed commit using the same receipt |

These are isolated model capability tests inside the OmniRoute evaluator. The sites are temporary, loopback-only HTML fixtures. Tabs use a controlled state machine. Files are generated in memory. Delegation is a separate inference with no customer context. Recovery injects a temporary tool error. These checks do not certify a production browser session, OpenClaw child deployment, customer-site access, unrestricted code execution, or a real host restart. Production OpenClaw field receipts, timing, task failures and customer ratings complement the lab.

Each valid answer scores 0–100. SQL receives partial credit for passing snapshots. Provider errors, substituted targets, cache hits and interrupted dispatches remain unavailable. The lab never stores prompt or reply text. Chat needs an average of 80 across Arabic, Egyptian follow-up, reasoning and JSON, with both Arabic checks at least 75. Agent needs an average of 85 across its ten checks, with JSON, tools, recovery, delegation and coding each at least 75. Each channel requires all its expected measurements. A qualifying Agent is recommended first, and the report shows eligibility separately for both channels. A fully measured candidate reaching 60 without qualifying can be reviewed as a backup. Below 60 the recommendation is exclusion. Missing measurements without a qualifying channel result in insufficient evidence. A partial score cannot unlock a channel that lacks evidence.

A grant lasts 14 days. A fresh completed run of the same suite replaces its predecessor. Changes are shown in percentage points when the two most recent completed runs both have all measurements. A negative change flags the result for review. Membership stays unchanged. Individual failures and missing provider prices remain visible. Latency covers each complete trial, including tool steps. Monetary values come from the positive router response-cost header in nanodollars. A missing quote or ambiguous zero remains unpriced. Provider billing reconciliation stays in the finance panel.

## Limits and deployment

- Both rounds use a fixed suite with different values. Maximum normal inference attempts are 54 for two rounds and 81 for three. Identity negotiation may consume an additional attempt. The shared 450-attempt rolling day includes scheduled probes, child requests and failed calls. Reservations are transactional. Unused slots are released. An interrupted lease conservatively retains its reserved slots and records an evidence gap instead of replaying the trial.
- The existing timer streams the current release's **lib/model-evals.mjs** into the private OmniRoute process. Verify **lord-eval.timer** and **lord-eval.service** using the [host procedure](intelligent-routing.md). Deploying the web files alone does not install a missing timer. A heartbeat older than ten minutes blocks new starts. Signed pending requests expire after 30 minutes. The worker skips calls when the signed protection policy is unavailable.
- Direct IDs assigned to free quota pools are excluded from lab and scheduled dispatch using per-sync digests. A policy update takes effect on the next sync. Keep protected free credentials separate from differently named aliases and do not share a limited connection with an evaluation pool. No cross-alias identity is inferred.
- Only approved model digests and finite actions pass through the web command endpoint. Test tools cannot access production URLs, browser cookies, files, credentials, or external accounts. History is bounded to 90 days for completed or stopped runs. Inventory shows up to 96 targets within the telemetry byte limit, prioritizing active runs and staged candidates. A staging combo supports up to 48 candidate steps in the lab.
- A signed health hold removes a target from the affected managed task projections. With zero healthy alternatives, the last authorized route, or the first authorized member on a cold start, stays available. The lab reports affected categories on the next sync. The ordinary ranking is restored after the hold clears. Direct overrides and the two source combos are separate controls.
- Tests run with synthetic router responses and local SQLite. Use **node --test test/benchmark-lab.test.mjs test/model-evals.test.mjs test/field-performance.test.mjs test/router-timing.test.mjs** and **CHROME_BIN=/path/to/chrome python3 test/benchmark_browser.py**. These tests never call a paid model.
