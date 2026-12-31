# Finance center

Open **Admin → AI & costs**. Costs, subscriptions and statement reconciliation use the month picker in UTC. The quota section always shows the current operating period. All sections require the existing operator identity. Viewing a report leaves model traffic, allowances and routes unchanged.

## 32 · Real cost dashboard

**Investigation.** Lord's workflow can invoke several models, subagents and reviewers for one task. A second sum of session totals would count some calls twice. A route may be an alias for more than one model, so the selector alone is insufficient evidence. The existing [model accounting rules](model-accounting.md) define the cache split, rates, fractional USD precision and treatment of provider invoices.

**Plan and implementation.** Start from each distinct ledger receipt. Pair it with the signed token status and the price captured when dispatched. Group by owner, exact job prefix, resolved model and route, or individual invocation. A review step belongs to the job even if it used the chat channel. The per-call view includes the input and output counts, cache hits, three admission rates, timing of settlement, channel, receipt state and source of the model attribution. When performance telemetry rotates, preserve only model and quote evidence tied to a ledger row. Old records with no remaining evidence remain unresolved.

**How to read it.** Select an account to see its tasks. Select a task or model to inspect calls. Filters support an exact handle, task ID, direct model or route. Pages contain up to 40 rows. Monthly reports use read-only SQLite snapshots in at most two background workers. Heavy grouping runs separately from customer chat and admission callbacks. The priced subtotal includes confirmed zero tariffs. A separate router estimate covers only missing prices. Missing and unconfirmed calls remain visible. An estimate is never a cash charge. A combined provider statement reconciles the monthly total through the existing invoice control. It does not prove how much one specific model cost.

**Acceptance.** Confirm distinct jobs with common prefixes stay separate, exact zero prices override estimates, a missing receipt remains visible, retained evidence survives cleanup and a private prompt never appears in the API. Check that a non-admin receives HTTP 403.

### Diagnosing incomplete pricing

The call view and monthly statement use the same evidence rules. A unique signed OmniRoute cost takes priority. The next source is the immutable admission price, including a confirmed zero. The call view identifies the source and the grouped views count matched calls. An unpriced call can have one retained router estimate or one estimate from a verified account-specific tariff that covered its execution time. Both stay outside recorded costs. Rotation of performance telemetry preserves quotes even when the backend identity was missing.

The statement groups remaining calls by the first missing condition. Open the call view to locate individual records. Check the execution receipt first, then the token split, verified model and account identity, effective tariff and observed cache hits. A legacy call without enough evidence can remain unresolved. A combined provider invoice can close the monthly model bill while individual call costs stay unknown.

## 33 · Subscription profit monitor

**Investigation.** Plan prices, trial assignments and active entitlements do not prove collection. [Balance reporting](https://docs.stripe.com/reports/balance) separates gross cash flow and transaction fees. Lord already authenticates its own USD billing adapter and deduplicates settlement IDs.

**Plan and implementation.** Bind each new signed call reservation to a single matching paid entitlement before dispatch. Manual assignments, older calls and overlapping subscriptions stay unassigned where attribution is uncertain. Use actual receipts, refunds, fees and metered model costs. The dashboard shows an opaque subscription reference and avoids displaying provider subscription IDs. The same subscription can have separate rows for different plans. This is cash accounting for the UTC month, so an annual upfront payment is recorded in the month of settlement.

The existing signed adapter accepts optional `settlement.feeCents`, a non-negative integer for the processing expense on that event. Send gross settlement cents and send zero for a confirmed zero fee. Omission means no verified fee amount. Replays must match the original evidence. A positive fee records one linked expense in the main cash ledger. Avoid entering it again manually.

**Reading the result.** Partial contribution equals receipts minus refunds, known fees and priced model costs. Net remains blank if required evidence is missing, if a combined provider bill supersedes individual costs, or if shared operating expenses have no allocation. To model shared costs, enable the token-share scenario. This apportions general expenses across all measured usage and plan expenses within the plan. The denominator includes free and unattributed usage and does not change when filtering an account. The result is a simulation. It does not write expenses, change entitlements or presume costs are complete outside the recorded books.

**Acceptance.** Check replayed fees, refunds, expiry while a call is in flight, inactive and overlapping plans, partial coverage, expense allocation before filtering, and missing fee evidence.

### Plan margins at current prices

Each read uses the current monthly catalogue price and the selected UTC month's usage. The sample counts each account with usage once per plan, including manual grants. A price edit therefore changes the scenario without rewriting actual receipts, grants or cash. The free plan uses zero. Plans without a published price can still show break-even costs.

Break-even per account equals measured model costs plus plan expenses and the plan's token-weighted share of general expenses, divided by the sample size. Payment fees and refunds depend on the actual sale and stay in the separate settlement report. Projected contribution subtracts break-even from one monthly price. A percentage requires a positive price. No usage, unallocated expenses, a receipt gap or a combined invoice leave the affected projections pending. Usage during an open month is partial and is never extrapolated.

Enter **Target margin (%)** and choose **Recalculate plans** to see a minimum price before processing fees and refunds. The optional `view=plans` parameter `targetBps` is an integer from 0 to 9999, with 2500 for 25%. The default is break-even. Divide the full unit cost by one minus the target fraction, then round up once to cents. For example, a unit cost of $1.5000000001 at 25% requires $2.01. A positive target on a confirmed zero cost requires a positive price. No price is published by this control.

When every missing price has a router quote, **Includes OmniRoute estimates** identifies a separate projection. A partial set of quotes or a tariff-only estimate cannot fill it. A matched cost replaces its quote on the next read, including an explicit zero. The margin percentage and recorded net remain pending for incomplete metering. Each subscription row also compares its own usage against one current monthly price if attribution is unambiguous. With shared expenses, enable the allocation scenario first. Select the account to inspect all its calls for the month across subscriptions.

For integrations, use `pricedUSD` on the account, task, model, call and plan views, and `amountsUSD` for subscriptions. These decimal strings preserve up to ten fractional digits, with null for an absent priced subtotal. The `omni` count includes matched costs only. The `scenario` object carries `basis` (priced, routerEstimate or null), `unitUSD`, `contributionUSD` `minimumUSD` and `meetsTarget`. The target check compares the actual price with the precise minimum even if the displayed percentage rounds up to the target. Subscription minimums use break-even. An unknown list price leaves projected contribution blank even if a minimum can be computed. Neither projection modifies historical costs, collections or access.

### Reconcile monthly statement

Open **Reconcile monthly statement** or **مطابقة كشف الشهر** for the selected month. Each row in the cash journal represents one recorded movement. A fee debit points back to the source payment reference. The payment uses the same opaque subscription reference as Profit Monitor. The statement omits raw transaction IDs, private notes, external subscription IDs and user prompts. Each page shows up to 40 movements and totals for the entire month.

1. Start with signed gross receipts less refunds. Deduct recorded fees and the priced portion of subscription calls to obtain partial subscription contribution.
2. Add net manual receipts. Deduct operating expenses, any difference between linked fee debits and fee evidence, and the priced portion of unassigned calls. This reconciles partial contribution to the cash ledger without deducting a processor fee twice.
3. Use **Reconcile model invoices** after month end to record the combined provider total once. The latest active invoice replaces the model subtotal for that month. An explicit zero is valid. Reversing the total restores the metered basis. The statement calculates differences at the ledger's precision of ten decimal places in USD. With incomplete pricing the remainder is unassigned. With complete pricing the difference is the invoice less metered charges.
4. Check the missing-fee count and any inconsistent links. Net remains pending for missing fees, contradictory ledger evidence, an empty month, or incomplete model costs with no invoice. A visible net describes the entries recorded in Lord. Off-platform sales and expenses require their own evidence.

### Completing fees from a processor statement

Use a UTF-8 CSV with this exact header.

```csv
provider,transaction_id,day_utc,kind,amount_usd,fee_usd
```

- Use the adapter provider and transaction ID without the provider prefix, the UTC settlement day in `YYYY-MM-DD`, and the original movement type `income` or `refund`. Send the positive gross amount for either type. Both amounts are in USD, with a period as decimal separator and at most two decimal places. An explicit zero confirms no fee. Omit rows with unknown fees.
- Select the applicable month and upload at most 200 rows and 24,000 bytes per batch. **Preview matches** compares each row with a signed movement and shows the original and submitted values. One conflict or absent movement blocks the whole batch. Duplicate IDs within one provider are invalid. Exclude any fee already entered manually to prevent double counting.
- **Record missing fees** confirms the incremental expense. The server rechecks the file, actor, month, matching ledger data and accounting revision in one immediate transaction. It adds only absent fees. Each positive fee creates one expense dated and allocated to the original payment. A zero creates evidence without an expense. The database retains the operator, timestamp and batch digest. The CSV itself stays out of the ledger and audit log.
- An approved import leaves access grants, gross receipts, refunds, customer balances, invoices and tariffs unchanged. Replaying the original fee-less callback remains safe. A contradictory signed amount is rejected. A supplementary file cannot overwrite existing fees or create a missing sale. Resolve missing settlements through the authenticated adapter.

The billing adapter resolves tiers from the registered plans and limits. The free tier remains ineligible. Account counts include registered tiers with no current members. Active manual assignments still take precedence. For overlapping subscriptions the web process, worker and admin counts use the same `billing_priorities` registry, then expiry. Initialization preserves prior precedence and leaves existing ranks intact. A newly registered tier without an explicit rank starts at zero. Prices and sales totals have no bearing on membership selection.

## 34 · Free quota manager

**Investigation.** A member's token balance and a provider's pooled allowance have separate limits. [Cloudflare’s published example](https://developers.cloudflare.com/workers-ai/platform/pricing/) uses model-specific Neurons and distinguishes free-plan limits from paid overage. The panel has no built-in assumption that one token equals one provider unit. [SQLite immediate transactions](https://sqlite.org/lang_transaction.html) give simultaneous holds one writer at a time.

**Plan and implementation.** Add a separate provider reservation inside the existing signed token transaction. Scope each pool to the registered, enabled direct routes on one dedicated account. Pool counters are shared across plans, chats, agent steps and reviewers. Recheck provider, tariff and route before every reservation. Missing usage freezes the pool through the reset. Known cancellation releases the member's balance but leaves the upstream reserve conservative. A detected unexpected resolved model or fallback pauses the pool pending review. An invocation crossing a reset reserves capacity on either side where its debit may land.

### Setting up a protected account

1. Use a dedicated upstream account with overage disabled, no paid fallback and no other traffic. Exclude those credentials from mixed combos and independent tools. The web service cannot inspect a hidden provider account or enforce a third-party billing setting. Keep strict access blocked until this is verified.
2. Register each direct model in **AI & costs** at a confirmed zero input and output tariff and a zero or blank cache tariff. A mixed alias such as `chat`, `agent` or `lord-ir-*` is ineligible. Leave paid model prices intact.
3. Add a shared pool, select all routes sharing that allowance and enter usage already consumed. Use a daily or monthly UTC cycle matching the provider. Keep capacity in reserve for delayed reporting. If the provider uses different boundaries, configure a conservative lower budget or leave the pool paused.
4. Choose requests, tokens or provider units. Requests reserve one each. Tokens reserve the operator's maximum possible full request, then debit verified usage. Set a ceiling that covers the entire permitted context and output. Provider units debit the whole per-request ceiling. For example, if an account bills in Neurons, supply an upper bound in Neurons across all selected models. Unsupported or unbounded pricing needs a provider-side hard stop.
5. Route the intended plan to the approved direct models. Review the preview of ineligible plan routes. Enable **Restrict plans to free pools** to reject unguarded routes on that plan, including overrides, review fallbacks, unverified media and combinations. No plan is restricted automatically.
6. Monitor remaining capacity, reservations, unconfirmed debits, warnings at 20% and the next reset. Increase the external usage counter if other consumption is discovered. The counter cannot decrease within a cycle.
7. **Pause calls** blocks the selected routes. **Disable guard** releases protection only outside restricted plans after a separate confirmation and requires all holds to settle first. Reconcile external usage before enabling it again. All operator changes require the latest revision and are audited. Credentials and provider requests stay outside the settings form.

**Acceptance.** Test simultaneous members, retries, admission rollback, over-limit requests, cross-plan fallback, price changes, missing evidence, a stale edit, a period boundary, a mismatched delivery and permission checks. Never generate provider usage for these tests.

### Rotation and reported allowance

Provider windows are signed router observations. They show an observation time, remaining percentage and any known reset. An omitted figure is unknown. A provider percentage alone does not establish that a connection is free. The pool warning threshold is editable. Plans come from the current registry. New token plans start with no live allowance until configured.

For direct routes also present in the signed inventory, a pool follows one connection generation only. A price conflict, multiple connections, an exhausted provider window or a missing or stale previously bound identity blocks the next reservation. A verified replacement must be confirmed against the current snapshot on the edit form. The pool keeps consumed units and outstanding holds. Strict plans require a fresh signed inventory with one bound connection, explicit deactivation of both emergency and global fallback, a positive provider allowance window and a current administrator-confirmed zero input, output and cache tariff under **Operations & quality → Model tariffs**. Missing or expired evidence stops the next reservation. Unbound direct routes can still use an operator-managed pool outside restricted plans.

The quota panel reports blockers per route. A positive signed OmniRoute cost on a strict call stops subsequent strict calls on that pool if the same connection is still bound. The pool keeps only the invocation reference, route, pool, timing and connection fingerprint for 31 days to cover the 30-day archive scan and settlement delay. Other pool evidence still expires after two days. Migration cannot recover already expired references. Review the upstream account and explicitly confirm the connection before resuming. Existing usage remains charged to the allowance. No mixed combo is promoted to a free-only pool.

## Match monthly records and historical estimates

The monthly statement separates linked ledger rows, older ledger records without an admission, unmatched admissions and tasks without metering. The ledger subtotal explains the difference from the AI usage dashboard. Select a missing-price reason to inspect affected calls. Recorded cache coverage distinguishes a measured zero from an absent report.

The version 2 signed evaluator requests separate recent and archive windows, each covering at most five minutes of telemetry. Archive scans rotate over the preceding 30 days. Calls still require the same gateway key, exact route and token counts, one successful uncached chat completion, a matching admission, compatible timestamps and no identity conflict. The native request ledger requires one exact correlation ID. If OmniRoute stores a nullable provider or calculated USD snapshot in usage history, the account, provider, model, token counts, connection where available, and timing must resolve uniquely in both directions.

The archive stores an opaque digest, amount in USD 0.0000000001 units, source, resolved model and timestamp. The evidence replaces lower-priority estimates in reports without creating a payment, changing the user allowance or editing the original ledger. Streaming zero placeholders and absent prices cannot establish free use. Unsupported schemas, dense windows over 96 logical calls, failed joins, unsupported endpoints and expired source logs can leave costs unresolved. Version 1 evaluators continue to provide forecast-only positive quotes. Reconciliation with a provider invoice remains separate.

## Reproduce the checks

Run `node --test test/finance-center.test.mjs test/token-budget.test.mjs test/product.test.mjs test/router-timing.test.mjs` using Node.js 24. With Chromium, Playwright, OpenSSL and Python installed, run `CHROME_BIN=/path/to/chromium python3 test/finance_browser.py`. The browser test uses a fresh SQLite store, a local HTTPS endpoint and synthetic accounts. Outgoing model requests are disabled.

## Verify cost coverage and chat P95 in production

Open **Admin → AI & costs → Verify costs and chat P95 · Agent timing** in an existing administrator session. Choose the UTC month in AI & costs. The Arabic panel is **مطابقة التكلفة وقياس سرعة الشات والإيجنت**. The panel does not send prompts, initiate model requests or modify prices.

- The ledger breakdown assigns each call to one source. The matched USD subtotal is measured in 0.0000000001 USD units. A blank total means that no OmniRoute cost has been matched. Explicit zero receipts have their own count.
- The missing-reasons table ranks actual ledger rows with neither a recorded cost nor an estimate. A missing or estimated admission, invalid counts, a provider or model conflict and the 30-day retention cutoff are separate from missing or ambiguous router logs. Look at the monthly statement for unmatched token reservations and jobs without a ledger entry. These additional gaps explain differences in denominators.
- **Rescan monthly costs** gives priority to the available part of that month. During an explicit scan, each signed answer can release the next lease in a group of up to four consecutive archive windows. A minute of cooldown follows the group. The evaluator stops requesting follow-ups if an exchange is slow or unavailable. Routine archive reads retain the single-window cadence. Recent traffic stays on a separate lease. A run ends after reaching the lower bound, 512 requested windows or 24 hours. Only one run can be active at a time. The administrator, month and time are recorded in the audit log.
- An empty signed reply means the router returned no matching logical calls. A missing reply leaves the window unverified. Overfull replies cannot supply prices. During a requested scan the evaluator retries a smaller window until the ambiguity margins dominate. Reload the panel to see the latest signed activity and number of newly matched calls. Finishing the pass can leave missing evidence.
- The monthly chat sample contains completed native replies with valid first-text and completion timings. The release cutoff is the time this web process first observed the current deployed build in this database. A revision change starts a new observation, including a rollback. Check worker alignment separately in Operations. A manual UTC cutoff overrides this observation for the current comparison only.
- Before and after windows have equal lengths, limited by elapsed time since the cutoff and the chosen maximum of 1–30 days. They can cross month boundaries. Calls spanning a boundary and inconsistent timings are excluded. P95 uses the nearest rank, the first value at or above the 95th percentile. The change is after minus before in milliseconds and stays blank if either side lacks samples. Check sample counts, prepared versus unprepared traffic, and available gateway samples. Server completion timings exclude client network delays. A difference alone does not establish causality.

The existing authenticated finance API accepts `GET /api/admin/finance?view=verification&month=YYYY-MM&days=7`. Optional `cutoff` is UTC epoch milliseconds. The report returns `history.sources`, `history.missingReasons`, `history.matchedUSD`, `history.streams`, `history.run`, `latency.month`, `latency.before`, `latency.after` and `latency.delta`. Submit only `{"action":"rescanCosts","month":"YYYY-MM","confirm":true}` to `POST /api/admin/finance` to request another bounded pass. A successful request means the priority was saved. It does not prove that an evaluator is connected or that any receipt was recovered.


## Agent timing

The same comparison shows the last completed attempt per job. Its queue
entry must immediately precede its recorded start. The job, dispatch,
return, review and completion timestamps must agree. A resumed draft that
skips execution cannot reuse the timing of the previous attempt. Excluded
attempts are counted separately. Paused, failed and unfinished work belongs
in Failure Analysis.

Queue time ends when the worker takes the job. Dispatch ends when it sends
the job to the broker. Execution runs from dispatch to the returned result,
then review runs until the final checks finish. Total runs from queue entry
to completion. The optional first model request measurement starts at queue
entry and uses only requests recorded during the same execution. Report its
sample count separately. These are independent 95th percentiles. Adding
them cannot establish a total or a time to first visible model output.

### Share coverage and timing without disclosing calls

Open **Verify costs and chat P95**, choose a UTC cutoff if needed and refresh the comparison. **Download coverage and latency summary** exports the last accepted reading as JSON. The file contains the UTC ledger month, source counts, missing-evidence reasons, the selected month's scan progress when available, release observation and aggregate time windows in milliseconds. The comparison windows can cross a monthly boundary. It omits amounts, account names, model names, prompts, call identifiers and individual traces. The file is a local snapshot for analysis, not a signed receipt.

For a window of N completed samples the nearest-rank P95 is sample ⌈0.95 × N⌉ in ascending order. When this is the last sample in either comparison window a notice explains that the slowest observed case sets that value. A window with no valid completions keeps the difference null. Check the sample count of each subgroup as well.

## Operating review

Open **Admin → AI & costs → Operating review** or **مراجعة التشغيل**. Opening or refreshing this panel reads one consistent, private database snapshot. Closing it clears the tables. The existing admin-only finance worker handles `GET /api/admin/finance?view=operationsSnapshot`. Additional query fields are rejected. The result includes private financial totals. Keep it out of release receipts, public diagnostics and application logs.

- **Books.** The columns always represent the previous UTC calendar month and the current month to date, independently of the main month picker. Gross income and refunds include both manual cash entries and settlements. Processor fees, other expenses and the model bill are deducted once. A reconciled invoice replaces the model subtotal. Estimates stay outside net. A dash means no reading. A recorded zero requires evidence in the applicable ledger. An undetermined net can reflect missing costs, missing fees, inconsistent debits or absent records. A recorded net can only account for expenses entered in the books.
- **Coverage.** Signed provider, calculated and router ledger matches take precedence over admission prices. The two estimate categories and missing prices are separate. Reservation and task gaps can overlap with unconfirmed execution. Use **Verify costs** and **Reconcile monthly statement** for investigation. A provider-wide total is a cross-check, not an attribution to individual calls.
- **Timing.** The trailing seven days and the latest two web observation intervals use only completions entirely inside each period. When a new web revision is observed, the previous start is retained without an identifier. Only one previous interval is kept and times before that observation are not reconstructed. The periods can have unequal duration, traffic and workload. Compare equal windows in **Verify costs** before concluding that a change improved speed. Each stage's P95 is computed independently.
- **Capacity.** Peak concurrent users and tasks come from the last 24 hours of recorded run events, with a warning when the event limit truncates the sample. Actual overlap of agent requests on one account requires measured relay timings. A current worker limit requires a fresh heartbeat for the same policy version. These figures do not predict spare server capacity.
- **Operational evidence.** Review free-only policy bindings and signed costs, account access, validated browser control replies and missing physical-device evidence separately. Missing prices cannot establish free use. Local account disconnects cannot prove external permission revocation. A verified browser response cannot prove a human completed login or uploaded a file. Speech quality must be measured on the intended device.

The dashboard reads no credentials, prompts or voice recordings. Its aggregates never include individual receipt, user, model or task identifiers. Refreshing only reads existing evidence and never dispatches a model, provider or browser action.

### Read independent router totals

**Operating review** also shows the most recent authenticated two-month key snapshot, separately from Lord's matched call receipts. The local evaluator selects only the installed gateway key. It sends counts and decimal USD subtotals to the existing signed channel. An operator session is required to read them. Release logs and public status endpoints contain none of these amounts.

In usage history, provider-reported USD takes precedence over a calculated snapshot, including explicit zero. The cost ledger has zero defaults. Only a positive amount is included there. Never add the two sources together, or add them to the per-user ledger. A record may occur in all three. The provider subtotal is part of the usage subtotal. Retention may be incomplete, some tests share a key and failed requests may still incur charges. No subtotal proves cash settlement.

A missing table, oversized query, ambiguous key or expired reading means unavailable. A retained row count of zero does not establish zero spend. No model call, repricing, balance mutation or change to routing occurs when the panel is opened.

### Archive estimates and provider amounts

For successful calls with explicit reported token evidence, a positive provider charge on the OmniRoute call log can recover a missing usage receipt. A reported usage snapshot takes precedence, including an explicit zero. Existing admission and request checks still apply. Attributions require an exact connection or a unique signed call in the matching interval.

The cost ledger can use an attempt identifier separate from the call's reference. Only an archive window with positive recent gateway ledger evidence for the same month can seek a secondary match. The key, provider, model, input and output tokens, available split counts and times must match in both directions without competing rows. These are estimates only. An exact receipt supersedes an estimate. Estimates never settle a charge, establish free usage or determine net profit. Set LORD_ARCHIVE_LEDGER_ESTIMATES=0 to disable this supplementary check.

### Operating review by key

The operator can see the retained usage and cost ledger totals from the current Lord key, split by known inventory models and an unattributed bucket. The two sources can overlap. A model breakdown is shown only if it reconciles with the key total. The separate key balance deducts the ledger estimate from recorded cash after refunds, expenses and payment fees. It never adds call subtotals again. A missing price in the ledger, a fee inconsistency or an entered invoice suppresses that scenario. A missing upstream request is not detectable from the key total. Statements and per-subscription figures keep their own evidence requirements.

The worker ceiling is the lower of the active CPU count and configured ceiling. It is not the number of concurrent paying customers. The effective admission limit is set on active probes, so an idle worker can report a ceiling with no current admission measurement. The chat median averages both central observations for even sample sizes, rounded to a millisecond. P95 uses nearest rank.

### Managed combos and routing evidence

In **Operating review**, the seven-day totals cover all ledger calls. The requested selection is classified against a recent signed inventory. The resolved-model count uses retained execution evidence. A positive relay combo flag and a reported fallback are independent observations. Their absence cannot establish a direct request, a free call, or the absence of a retry. The free-plan and all-plan counts can have different denominators.

**Free quotas → Managed combos only** restricts a plan's chat, agent, review and vision calls to managed aliases present in the current signed inventory. Before enabling, check for incompatible routes and account overrides. A change needs the current quota revision and confirmation and is audited. A missing or stale signed list, a global fallback, a direct override or a route outside that list prevents dispatch while the policy is active. Removing the limit explicitly restores the plan's ordinary route policy. Changing combo membership does not require a code change.

The restriction does not constrain the cost of members inside a combo. Keep provider caps in force and review paid exceptions separately. Image generation, video generation and independent external tools have separate controls. The stronger free-pool restriction excludes combos and cannot be combined with this policy.
