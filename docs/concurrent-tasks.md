# Independent Agent tasks

Use **My tasks → Active** for the signed-in account and **Admin → Operations** for host admission, queue and measured overlap. Limits include the primary job. A team inside one job shares a single job identity and has separate [team controls](parallel-team.ar.md).

| Effective membership | Maximum active tasks for this owner |
| --- | --- |
| Starter / Free | 1 |
| Plus | 2 |
| Studio | 3 |
| Business | 4 |

## Admission

1. The [web service](../lib/agent-jobs.mjs) marks a draft eligible only on a live all-owner tenant installation. It must be a simple, independent text task at Fast or Balanced effort, with no project, previous result, selected message, file, specialist or explicit plan. The [classifier](../lib/parallel-jobs.mjs) excludes shared tools, sites, external state and many time-sensitive requests. A requested output format alone cannot enable overlap.
2. One worker owns dispatch for the SQLite file. It checks the live entitlement and the oldest queued work while claiming another job under the same write lock. An earlier exclusive task retains its place. Active plans, resumes and non-independent jobs prevent additional lanes. Each admitted extra task gets a separate workspace identifier.
3. The worker requires shared capacity, lane support, permission to start, no drain or reported CPU pressure and at least 2,688 MiB available. A second cold launch can overlap one already starting only when an agent is up, no private session is present, at least 5,120 MiB are available and measured CPU pressure is clear. The broker rechecks resources at launch. Worker parallelism and the host can lower throughput further.
4. The [token budget](../lib/token-budget.mjs) must be active. Admission holds the greater of 12,288 tokens and the high estimate for each extra job. An unmetered primary still starting also receives a hold. Four simultaneous minimum holds would require **49,152 available tokens**. The actual requirement depends on estimates, other calls and when the primary starts. A hold reserves capacity. The settled charge follows the usage receipt.
5. A lane hold lasts up to five minutes and is replaced as the corresponding model call is reserved. Leaving the running state clears the job's remaining lane and launch hold. A provider call with an ambiguous outcome has separate accounting. Do not clear it to force another submission.

## Measuring overlap

| Signal | What it establishes | Limits |
| --- | --- | --- |
| Run capacity test | How many disposable gateways handled concurrent synthetic turns under the current idle host limits | Uses a local responder. No external model, subscription or billing assertion |
| Running jobs and recent admissions | Jobs claimed together, reservations and free memory at admission | Can include startup, queueing at the gateway and review |
| Model requests overlapping on one account | Conservative overlap of metered requests belonging to distinct Agent jobs for a single owner | An aggregate across accounts. No account ID, provider diversity or evidence of successful output review |
| Owner task details and private router receipts | Per-task result, review, time and billed call correlation | Correlate all four jobs in the same window before attributing the aggregate to a trial |

[The overlap calculation](../lib/operations.mjs) examines up to the latest 2,048 Agent ledger rows over the prior 24 hours. It uses a positive actual charge, reservation and settlement timestamps, and a matching relay duration. It counts distinct jobs over a conservative common interval. Missing or inconsistent timings can undercount. A high value from an earlier trial can survive until it leaves the window.

## Controlled check with external models

1. Use an authorized test account. Record the release hashes, UTC time, effective plan and expiry, existing supplement, unspent balance, queue depth, CPU pressure and memory. Check that the configured provider has funds and that the route is enabled.
2. On an idle host first follow the [synthetic capacity procedure](operations.md#testing-concurrent-gateways). If an authorized temporary entitlement is needed, set its expiry and record the original state. The extra-token field **replaces** the existing supplement and expires at the allowance reset.
3. Start four distinct self-contained prompts in separate submissions on one account. For example, ask for a short original story in a different setting with a unique marker in each. Use text format and Balanced effort. Include no links, files, shared resources or live facts. Keep the IDs and exact UTC window private. A separate exact-length test helps distinguish scheduling from content review.
4. Confirm the expected account width and the actual overlap interval using matched relay receipts. Check four distinct outputs, review results, settled amounts and released launch holds. Check that a fifth job waits and that a shared-file task runs only after conflicting work settles. A provider or review failure is recorded separately from the overlap measurement.
5. While the trial plan is still effective, restore any agreed test supplement. Supplements are scoped to the owner, plan, period and reset boundary. End the temporary plan assignment, then re-open the member record and verify the effective plan and remaining balance. Keep original receipts and investigate uncertain runs through [recovery](recovery.md). Avoid replaying a held request to obtain a cleaner test.

For isolated checks run the following from the repository root.

```sh
node --test test/tenant-parallel.test.mjs test/tenant-parallel-model.test.mjs test/admin-operations.test.mjs test/token-budget.test.mjs
```
