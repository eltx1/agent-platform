# Finance center

Open **Admin → AI & costs**. The cost and subscription sections use the month picker in UTC. The quota section always shows the current operating period. All three sections require the existing operator identity. Nothing starts a model, extends an allowance or changes a route when viewed.

## 32 · Real cost dashboard

**Investigation.** Lord's workflow can invoke several models, subagents and reviewers for one task. A second sum of session totals would count some calls twice. A route may be an alias for more than one model, so the selector alone is insufficient evidence. The existing [model accounting rules](model-accounting.md) define the cache split, rates, fractional USD precision and treatment of provider invoices.

**Plan and implementation.** Start from each distinct ledger receipt. Pair it with the signed token status and the price captured when dispatched. Group by owner, exact job prefix, resolved model and route, or individual invocation. A review step belongs to the job even if it used the chat channel. The per-call view includes the input and output counts, cache hits, three admission rates, timing of settlement, channel, receipt state and source of the model attribution. When performance telemetry rotates, preserve only model and quote evidence tied to a ledger row. Old records with no remaining evidence remain unresolved.

**How to read it.** Select an account to see its tasks. Select a task or model to inspect calls. Filters support an exact handle, task ID, direct model or route. Pages contain up to 40 rows. Monthly reports use read-only SQLite snapshots in at most two background workers. Heavy grouping runs separately from customer chat and admission callbacks. The priced subtotal includes confirmed zero tariffs. A separate router estimate covers only missing prices. Missing and unconfirmed calls remain visible. An estimate is never a cash charge. A combined provider statement reconciles the monthly total through the existing invoice control. It does not prove how much one specific model cost.

**Acceptance.** Confirm distinct jobs with common prefixes stay separate, exact zero prices override estimates, a missing receipt remains visible, retained evidence survives cleanup and a private prompt never appears in the API. Check that a non-admin receives HTTP 403.

## 33 · Subscription profit monitor

**Investigation.** Plan prices, trial assignments and active entitlements do not prove collection. [Balance reporting](https://docs.stripe.com/reports/balance) separates gross cash flow and transaction fees. Lord already authenticates its own USD billing adapter and deduplicates settlement IDs.

**Plan and implementation.** Bind each new signed call reservation to a single matching paid entitlement before dispatch. Manual assignments, older calls and overlapping subscriptions stay unassigned where attribution is uncertain. Use actual receipts, refunds, fees and metered model costs. The dashboard shows an opaque subscription reference and avoids displaying provider subscription IDs. The same subscription can have separate rows for different plans. This is cash accounting for the UTC month, so an annual upfront payment is recorded in the month of settlement.

The existing signed adapter accepts optional `settlement.feeCents`, a non-negative integer for the processing expense on that event. Send gross settlement cents and send zero for a confirmed zero fee. Omission means no verified fee amount. Replays must match the original evidence. A positive fee records one linked expense in the main cash ledger. Avoid entering it again manually.

**Reading the result.** Partial contribution equals receipts minus refunds, known fees and priced model costs. Net remains blank if required evidence is missing, if a combined provider bill supersedes individual costs, or if shared operating expenses have no allocation. To model shared costs, enable the token-share scenario. This apportions general expenses across all measured usage and plan expenses within the plan. The denominator includes free and unattributed usage and does not change when filtering an account. The result is a simulation. It does not write expenses, change entitlements or presume costs are complete outside the recorded books.

**Acceptance.** Check replayed fees, refunds, expiry while a call is in flight, inactive and overlapping plans, partial coverage, expense allocation before filtering, and missing fee evidence.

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

## Reproduce the checks

Run `node --test test/finance-center.test.mjs test/token-budget.test.mjs test/product.test.mjs test/router-timing.test.mjs` using Node.js 24. With Chromium, Playwright, OpenSSL and Python installed, run `CHROME_BIN=/path/to/chromium python3 test/finance_browser.py`. The browser test uses a fresh SQLite store, a local HTTPS endpoint and synthetic accounts. Outgoing model requests are disabled.
