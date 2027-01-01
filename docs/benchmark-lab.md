# Model Benchmark Lab · 36

## What the lab answers

The existing [routing measurements](intelligent-routing.md) compare members after admission. Their small probes cannot supply an operational readiness decision for a new candidate. The lab adds an operator-controlled qualification path. The plan is to isolate the target, grade a versioned suite twice or three times, expose missing evidence explicitly and check eligibility again when a member joins a production combo.

The design follows [evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices) for task-specific criteria and repeatable checks. [OpenClaw sub-agent behavior](https://docs.openclaw.ai/tools/subagents) informs the separation of parent and child context. The database gate uses [SQLite triggers](https://www.sqlite.org/lang_createtrigger.html) and coding tests run through [Node SQLite](https://nodejs.org/api/sqlite.html) in a separate in-memory database.

## Operator flow

1. In **Admin → AI & costs → Model Benchmark Lab**, select an existing Chat or Agent member. Choose two or three rounds. Check the free-only requirements below before pressing **Test & Evaluate**. This submits a request to the signed evaluator queue. It uses synthetic data and does not spend a member's credits.
2. To qualify a new model, create a separate flat **lord-lab** pool in OmniRoute. Stage only permitted candidate model steps with their connection settings. Keep this pool out of customer routes. A new provider connection alone authorizes zero lab requests.
3. Automatic staging and the admission gate start **off**. To opt in, choose **Enable automatic checks and admission gate** and confirm. On the next signed sync, the service schedules the configured number of rounds for approved staged targets outside the active pools. A staged model already used on one channel can be rechecked manually. The admission rule applies when the signed heartbeat confirms activation and the staging pool exists. A missing pool or a paused policy disables the gate. Refresh to verify the effective policy.
4. **Refresh** displays the latest signed snapshot. Provider runs execute in the background. The table includes measured speed, repeated grades, missing samples, failure codes and provider cost coverage. **Stop test** takes effect on a subsequent sync. The current batch may finish before that sync. Stopping a run never retries a customer action.
5. Review the verdict, individual scores, price coverage and score changes. A passing grade leaves customer routing unchanged. Use **Request admission to Chat** or **Request admission to Agent** to request a single destination. The evaluator checks the exact model and connection again before updating the destination. A failing retest invalidates later admissions for that channel.
6. To roll back automatic qualification, pause the gate, wait for the effective policy to change and check the queue. If the signed worker is unavailable, an authorized OmniRoute operator can remove the dedicated staging combo to disable the gate. Removing staging alone does not edit Chat or Agent. Pause the requested policy before recreating the staging pool.

## Admit a qualified connection

Select the candidate in the lab and press **Refresh**. Admission controls appear only for destinations offered by the signed evaluator and approved by the current server policy. The connection needs an explicit pin, a verified zero tariff, active free-only authorization and a current passing grant for the selected channel. A protected connection, an automatic binding, a conflicting or incomplete inventory, enabled fallback, an expired grant, a pending change or an active test can suppress the controls. A benchmark recommendation alone never unlocks admission.

1. Inspect the selected candidate, destination and current membership. Confirm the prompt only if the model and destination match the intended change. The prompt omits connection identifiers and credentials. Cancelling leaves the queue unchanged.
2. **Request pending** means the command is queued. Wait for synchronization and press **Refresh**. Avoid a second submission. If the router rejects the command or it expires, review the current configuration and eligibility before trying again.
3. Verify **Router confirmed admission** and the selected channel in the current member list. A confirmation of an earlier change can outlive the membership. A subsequent manual change or pause can remove it.
4. The evaluator appends the approved step to the selected pool and removes its staging copy, retaining the staging pool. An existing member of the other customer pool remains there. To enable both channels, refresh after the first confirmation and request the second separately if it remains eligible. **Pause in combos** affects all listed pools for that member.

### إضافة اتصال من لوحة الإدارة

من **الذكاء والتكلفة ← معمل تقييم الموديلات** اختار الموديل واضغط **تحديث**. ظهور زر **طلب الإضافة إلى الشات** أو **طلب الإضافة إلى الإيجنت** معناه إن الاتصال المحدد مؤهل للقناة دي. لازم الاتصال يكون مثبّت صراحةً، بتعريفة صفر موثّقة وإذن مجاني ساري، وناجح في اختبارات القناة. لو الزر مش ظاهر، راجع صلاحية النتيجة وإعدادات التحويل والعضوية الحالية وأي طلب معلّق.

راجع اسم الموديل والقناة في رسالة التأكيد. **الطلب في الانتظار** معناه إن الموجّه لسه ما أكّدش الإضافة. اضغط **تحديث** بعد المزامنة وتأكد إن القناة ظهرت ضمن العضوية الحالية. لو الطلب اترفض أو انتهت مهلته، راجع حالة الاتصال قبل إعادة الطلب. إضافة القناة التانية بتحتاج طلب مستقل، وإيقاف العضو مؤقتًا بيشمل كل الكومبوهات المعروضة له.

## Free-only checks and changes to a connection

The signed inventory is refreshed independently of model calls. In the tariff registry, select the exact connection, record a documented zero tariff including cache reads and set a validity interval. Enable the connection in the lab only after verifying the provider refuses overage and has no paid failover. A single matching active account can be pinned for each probe automatically. A second account or a changed credential needs fresh review. A probe using an implicit choice cannot grant admission to an unpinned combo step. Configure an explicit pin when qualifying for admission. The evaluator requires Emergency Fallback and the global combo fallback to be off. The evaluator checks its effective flag, the account generation, rate conflicts, exhausted quota windows and the short-lived signed permission before each dispatch. Known customer quota pools remain excluded. The provider’s own hard stop is essential because the router can fail over internally before returning a response. No claim about a free tier is inferred from a model or provider name.

An approved active member enters the automatic queue when retesting is enabled. The staging switch controls new candidate admission separately. A retest interval of zero turns off active automatic runs. A rolling budget of zero pauses all new evaluations and scheduled probes after synchronization. Previously dispatched calls can finish. Changing score requirements, grant lifetime or required rounds invalidates admission grants. A stopped run can be restarted manually. A changed key or endpoint creates a new generation. Recheck the binding, tariff and authority before sending new probes. Never copy a tariff to another account based on the label.

**Evaluation and retest policy** also controls the time between dispatches, sampling interval, probe freshness, tie margin, and the speed weight and time baseline for simple calls. Settings carry a revision. Refresh after a concurrent edit. **Model health** controls minimum field samples, quality floor, single-account and general ranking penalties as well as the incident window and temporary exclusion. Scheduler bounds and data retention limits are separate safety constraints.

## Audit a provider change

The selected member shows its source pools, enabled connections, global combo fallback and emergency fallback for direct requests. A configured member may have no observed traffic. The rolling day contains only identified upstream attempts on the current connection generation. Cache hits, HTTP trace copies, ambiguous identities and truncated windows cannot provide a count. These observations contain no prompts, response text, upstream addresses or credential IDs. Check the provider statement for actual charges.

**Pause in combos** submits a short-lived, signed request for a specific member. It affects all listed source pools and their task projections. A second submission waits for acknowledgement. The router locks its catalog, checks the exact snapshot and requires an enabled alternative in each affected pool. The test queue for that member stops. Other members keep their order. A failed change rolls back as a unit. The router holds the saved steps privately. Refresh after the next heartbeat and allow for the router's read cache. In-flight requests may complete. Direct routes, upstream credentials and unrelated combos stay unchanged. Verify any separate global fallback explicitly.

**Restore to combos** uses the saved positions, requires the same account generation and source pool identities, and respects the current admission gate. After a credential rotation or a conflicting manual edit, review the change in OmniRoute. A pause records a reversible membership change. A later operator can still explicitly change the source pool upstream.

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

Each valid answer scores 0–100. SQL receives partial credit for passing snapshots. Provider errors, substituted targets, cache hits and interrupted dispatches remain unavailable. The lab never stores prompt or reply text. The following starting values are editable in **Evaluation and retest policy**. Chat needs an average of 80 across Arabic, Egyptian follow-up, reasoning and JSON, with both Arabic checks at least 75. Agent needs an average of 85 across its ten checks, with JSON, tools, recovery, delegation and coding each at least 75. Each channel requires all its expected measurements. A qualifying Agent is recommended first, and the report shows eligibility separately for both channels. A fully measured candidate reaching 60 without qualifying can be reviewed as a backup. Below 60 the recommendation is exclusion. Missing measurements without a qualifying channel result in insufficient evidence. A partial score cannot unlock a channel that lacks evidence.

The initial grant lifetime is 14 days. A fresh completed run of the same suite replaces its predecessor. Changes are shown in percentage points when the two most recent completed runs both have all measurements. A negative change flags the result for review. Membership stays unchanged. Individual failures and missing provider prices remain visible. Latency covers each complete trial, including tool steps. Monetary values come from the positive router response-cost header in nanodollars. A missing quote or ambiguous zero remains unpriced. Provider billing reconciliation stays in the finance panel.

## Limits and deployment

- Both rounds use a fixed suite with different values. Maximum normal inference attempts are 54 for two rounds and 81 for three. Identity negotiation may consume an additional attempt. The shared rolling day, initially 450 attempts, includes scheduled probes, child requests and failed calls. Reservations are transactional. Unused slots are released. An interrupted lease conservatively retains its reserved slots and records an evidence gap instead of replaying the trial.
- The existing timer streams the current release's **lib/model-evals.mjs** into the private OmniRoute process. Verify **lord-eval.timer** and **lord-eval.service** using the [host procedure](intelligent-routing.md). Deploying the web files alone does not install a missing timer. A heartbeat older than ten minutes blocks new starts. Signed pending requests expire after 30 minutes. The worker skips calls when the signed protection policy is unavailable.
- Direct IDs assigned to free quota pools are excluded from lab and scheduled dispatch using per-sync digests. A policy update takes effect on the next sync. Keep protected free credentials separate from differently named aliases and do not share a limited connection with an evaluation pool. Where a signed inventory binding exists, every lab target on that connection is excluded, including other model aliases. The operator must isolate any unobserved aliases separately.
- Only approved model digests and finite actions pass through the web command endpoint. Test tools cannot access production URLs, browser cookies, files, credentials, or external accounts. History is bounded to 90 days for completed or stopped runs. Inventory shows up to 96 targets within the telemetry byte limit, prioritizing active runs and staged candidates. A staging combo supports up to 48 candidate steps in the lab.
- A signed health hold removes a target from the affected managed task projections. With zero healthy alternatives, the last authorized route, or the first authorized member on a cold start, stays available. The lab reports affected categories on the next sync. The ordinary ranking is restored after the hold clears. Direct overrides and the two source combos are separate controls.
- Tests run with synthetic router responses and local SQLite. Use **node --test test/benchmark-lab.test.mjs test/model-evals.test.mjs test/field-performance.test.mjs test/router-timing.test.mjs** and **CHROME_BIN=/path/to/chrome python3 test/benchmark_browser.py**. These tests never call a paid model.

## Reproduce a CPU-only check

The optional adapter runs the same lab functions with a local ChatML-compatible GGUF, including all actual generations and follow-up turns. Install node-llama-cpp separately in an isolated working directory. The runner has no remote model fallback. It reads a local file, loads a prebuilt CPU binary, supplies only the declared tool schema and accepts a single tool call in a tool_call block. It never registers a target in production or writes a grant. Results include generation time and prompt and completion counts. Provider cost is absent. CPU and hosting costs are outside this check.

```sh
node scripts/benchmark-local.mjs /path/to/model.gguf /path/to/runtime-directory 2 2
```

The 2026-12-30 check used node-llama-cpp 3.22.5 and both upstream Q4_K_M weights verified against their LFS SHA-256 records. The 0.5B run used two CPU threads and the 1.5B run used three. These measurements cannot rank production services by latency.

| Local model | Graded | Score | Inference calls | Input / output tokens | Total trial time | Result |
| --- | --- | --- | --- | --- | --- | --- |
| [Qwen2.5 0.5B Instruct](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) | 24 / 24 | 0% | 24 | 2320 / 3581 | 125.613 s | Exclude |
| [Qwen2.5 1.5B Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) | 24 / 24 | 8% | 24 | 2320 / 3396 | 172.388 s | Exclude |

The larger model passed both SQL checks. Neither model passed the required tool-call contract, so the affected checks ended on their first generation. These results describe this adapter, prompt contract and quantization only. They provide no evidence about unrelated production deployments.

## Signed deployment check

For this release the operator requested one existing Chat member in Agent
and one previously connected Workers Free candidate in the isolated lab.
The finite order in the local evaluator is accepted only by the signed
installation during its activation window. It does not set ongoing model
preferences, override manual pauses or grant a permanent tariff. Completed
assignments stay in the normal editable source pools. Pausing them later
does not trigger an automatic restore.

The candidate must have one matching native binding, explicit free plan
evidence and a known account. A paid quote, quota exhaustion, changed
credential, emergency route, protected pool or missing verification blocks
evaluation. Qualification uses the current lab policy separately for each
pool. A failed tools category cannot qualify Agent. An empty result is not a
pass. The admin panel distinguishes the last decision from current pool
membership. The release check only reports aggregate outcomes.

### Rechecking a pinned active member

The reviewed release initially returned a blocked primary and ambiguous
secondary with zero attempts. One follow-up can address only this exact
refusal. Never repeat an addition, a completed or interrupted test, or an
operator pause. An explicitly authorized existing credited member can join
the other combo only on its own native account when the global combo
fallback is off. The direct-request emergency switch is a different setting
and remains untouched.

For the separately confirmed free installation, count enabled native
accounts, then verify the actual Chat binding. Without explicit plan
metadata the attestation requires the pre-existing named free connection,
the approved setup interval, one older disabled account with a different
account ID, the current Chat member and an unchanged credential generation.
Do not infer a free plan from the daily allowance display. An inconclusive
match leaves the request untested. No account, ID, key or credential is
transferred to the web service.

When direct emergency switching is enabled, a qualified active Chat member
can be checked using an isolated single-step priority combo. The evaluator
checks its stored definition, exact account allowlist, test lease and
identity on each dispatch, stops on mismatch, and removes only the unchanged
temporary entry. A disallowed API key is never expanded. A test of an
existing member leaves its Chat assignment intact. An Agent addition needs
its own passing grades.

### Read the last isolated qualification

Under **Latest deployment routing check**, the two routing lines show the recorded decisions and current Chat and Agent membership. **Last isolated qualification** explains the additional provider’s isolated run. Selecting another model changes the regular benchmark panel independently.

| Count | Interpretation |
| --- | --- |
| Full marks | Trials awarded the maximum score |
| Graded | All trials with a score, including partial credit and zero |
| Below full marks | Graded trials that missed the maximum |
| Ungraded | Trials with no reliable score |

For example, 23 full marks in 24 trials can mean either 24 graded answers with one below full marks, or 23 graded answers and one ungraded trial. The list identifies each affected check, round and reason. A timeout, transport error, HTTP status or missing grade leaves the quality of that answer unknown. The evaluator reports the overall decision separately. Required skills, evidence coverage, channel thresholds and routing policy can prevent admission even with many perfect scores.

While testing is in progress, counts cover recorded trials only. Older snapshots and inconsistent breakdowns retain the routing summary without the detailed list. The diagnostics contain no account identifiers, prompts or answers. Viewing them makes no model call and starts no retry.

### Read a supplemental check

A signed deployment can authorize one extra attempt for a single ungraded, read-only text check when the original request returned HTTP 408, 500, 502, 503 or 504. Eligible checks are Arabic, Egyptian Arabic, reasoning, coding and JSON. All other checks must have full marks. The original round and error remain visible. A scored answer keeps its grade, including a zero. Tool sequences, customer actions and requests without an eligible HTTP response are excluded.

**Pending** and **Stopped** show the original counts only. **Completed** shows the original counts and the combined result separately. For example, an initial 23 full marks and 23 graded trials out of 24 can become 24 full marks out of 24 checks after one successful supplemental attempt. That took 25 attempts in total. Each check contributes once to the combined result. Qualification thresholds and admission rules stay unchanged. Refreshing the panel only reads the latest report.

### قراءة آخر اختبار تأهيل معزول

تحت **آخر فحص للتوجيه بعد النشر** راجع قرار الفحص وعضوية الشات والإيجنت الحالية. تفاصيل الاختبار المعزول تخص المزوّد الإضافي. لو ٢٣ من ٢٤ محاولة جابت الدرجة الكاملة، راجع عدد المحاولات اللي لها تقييم. لو اتقيّمت الـ٢٤ كلها، يبقى فيه إجابة أقل من الدرجة الكاملة. لو اتقيّمت ٢٣ فقط، يبقى فيه محاولة من غير تقييم. هتلاقي اسم الاختبار والجولة والسبب لكل حالة.

انتهاء المهلة أو انقطاع الاتصال ما يثبتش إن الإجابة غلط. قرار القبول بيتحدد حسب شروط القناة والمهارات المطلوبة وضوابط التوجيه. لو البيانات التفصيلية قديمة أو غير متسقة، هيفضل ملخص التوجيه ظاهر. فتح التفاصيل ما بيشغّلش الاختبار من جديد.

لو بند نصّي واحد ما اتقيّمش بسبب عطل HTTP مؤقت ومؤهل، وكل البنود التانية جابت الدرجة الكاملة، ممكن النشر المعتمد يسمح بفحص تكميلي واحد لنفس البند. أي إجابة اتقيّمت بتحتفظ بدرجتها حتى لو كانت صفر. الفحص ما بيكررش إجراءات عملاء أو خطوات أدوات.

في حالة **قيد الانتظار** أو **توقّف** هتشوف أرقام الاختبار الأصلي بس. بعد **اكتمل** هتشوف النتيجة المجمّعة كمان. مثلًا، لو في الأصل ٢٣ بند من ٢٤ اتقيّموا وجابوا الدرجة الكاملة والبند الأخير رجع HTTP 503، نجاح الفحص التكميلي ممكن يخلّي النتيجة المجمّعة ٢٤ من ٢٤ بند بعد ٢٥ محاولة إجمالًا. كل بند بيتحسب مرة واحدة وشروط النجاح ثابتة.

### Follow-up after two missing reasoning measurements

The operator requested one fresh run for the existing free Chat connection after a second-round reasoning request and its supplemental check both returned HTTP 502. The status alone cannot establish whether the gateway, transport, provider or generation limit caused the failure. The affected test still requires the same exact integer. The new reasoning requests include a round label, ask the loopback connection to close and allow up to twice the usual lab output limit to accommodate hidden generation. No provider-specific parameters are sent. Other trials, tool limits, scoring criteria and the active customer settings stay unchanged.

The evaluator verifies both historical records before staging, retains them separately, then starts with zero measured trials. It requires the current signed permit and free binding again. A two-round suite needs room for up to 54 calls under the existing rolling counter before starting. Each trial is still reserved separately. Shared capacity, paid pricing signals, protected route aliases, account changes, a withdrawn Chat assignment or a mismatched isolated route can block the run. An interruption consumes its pending hold. Every check needs a fresh grade for admission. No earlier grade fills a missing round.

Refresh the deployment routing check in the admin panel to see progress across worker invocations. While queued, the candidate list may still show the prior completed run. Once a new run starts, the current trial counts refer to that run alone. The Agent membership indicator confirms whether admission succeeded. A stopped or unsuccessful attempt leaves the existing Chat assignment unchanged. Repeated restarts cannot arm another qualification or restore a later administrative removal.

### Independent review after the invoice result

The previous two-round run returned 23 full marks and one scored miss on the first invoice. The Agent deployment requires the configured minimum for **each** Agent skill. A 50% invoice grade misses the 75% floor even if the overall Agent score is 95%.

The file tool now returns the original text with real line breaks. Previously the evaluator encoded the file as JSON inside a JSON message. The available diagnostics cannot establish why the earlier answer failed. The prompt specifies separate, sequential reads and the same invoice ID and payment status conditions. The files, distractors, exact answer check and three-call limit are unchanged.

The follow-up request authorizes one new two-round suite for that signed free connection within the existing deployment window. It verifies the prior run, grant, generation and membership before queuing. It preserves the earlier results and starts with zero scored checks. The evaluator requires room for 54 calls under the shared rolling limit, an isolated single-account combo and a current signed permit. An identity challenge stops the review. A failed run cannot schedule another. Check the final routing decision and current Agent membership separately from the ordinary lab recommendation.
