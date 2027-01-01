# Model costs and operating margin

Open Admin → AI and choose a UTC month. All controls require an administrator.
The money figures use USD and do not change a member's quota.

- Enter USD per million input and output tokens to four decimal places.
  Cached input is optional. Leave it blank for a flat input rate. If cache hits
  have a separate rate, the response must report the split, including explicit
  zero. The relay accepts `cached_tokens` under either `prompt_tokens_details`
  or `input_tokens_details`. Missing, conflicting or invalid splits leave a
  discounted call unpriced without changing its measured token count.
  Separately reported cache writes can incur additional charges based on
  retention. They stay unpriced for reconciliation because the three rates
  cover ordinary input, cache reads and output only.
- Select rates only for a known rate schedule. Leave variable OmniRoute
  combinations, tiered pricing and media routes without a confirmed unit
  price unpriced. A provider list price or router prediction is not an invoice.
- New receipts retain their admission rates and the fractional cost to
  USD 0.0000000001. A repeated work identifier cannot reprice an existing
  call. Old microdollar entries stay as recorded.
- Recorded income less refunds and expenses less model costs gives the
  recorded operating margin. Enter fees and infrastructure in expenses.
  A free allowance, quota reset or account grant does not record revenue.
- Missing prices, missing receipts, unsettled holds or unmetered tasks hide
  the rate-based margin. The API field financials.margin is in microdollars
  and can be null. Legacy totals are partial aggregates for compatibility.
- After a UTC month closes, record the combined model cost from all provider
  statements under Reconcile model invoices, with an accounting reference.
  It replaces the calculated model total for that month's margin. Never
  record the same charge in expenses. A correction supersedes the previous
  total. Clearing it with a new reference reverses it. Changes retain an
  audit record. Reports show no guessed breakdown by day or plan.

### Connection tariffs and forecasts

Open **Operations & quality → Model tariffs**. The signed evaluator supplies
the current model inventory and opaque connection fingerprints. Changing
credentials can change a fingerprint. Check the model and connection before
recording a rate. A name containing “free” provides no pricing evidence.

The registry accepts two sources.

- A signed OmniRoute observation with validated input, output and cache rates
  can renew an automatic tariff for up to ten minutes. A price change ends the
  previous interval. Lost updates leave gaps. Zero-only router rates are ignored.
- An administrator can record a documented flat text tariff for a verified
  connection, including a connection with a retained receipt. Enter USD per
  million tokens for all three rates, a short source reference without secrets
  and UTC start and end times. The end is exclusive. Repeat the ordinary input
  rate for cache reads billed at that rate. Enter zero only when the terms
  confirm zero cost. Tiered pricing and separate cache writes need additional
  evidence. Overlapping terms are rejected. To correct a mistake, revoke its
  row and record the corrected interval. Changes are audited.

The single-request calculator uses currently active connection tariffs.
Historical forecasts apply the following precedence once per ledger key.

1. Use a signed, uniquely matched OmniRoute operating cost. Prefer provider
   USD snapshots, then calculated USD snapshots, then the positive amount
   on the matching successful request ledger receipt. A zero needs an explicit
   nullable snapshot. A streaming response can include zero before generation.
2. When a matched cost is absent, use the original admission cost, including
   its fractional residual and any explicit zero. The original proof remains
   available for audit even after a router match.
3. Otherwise use one positive OmniRoute quote in nanodollars from the relay,
   native receipt or retained archive. An absent or non-unique telemetry table
   cannot multiply calls.
4. Otherwise estimate from the matching connection tariff. The exact model,
   connection fingerprint and unique routed receipt must agree. Both the
   receipt and settlement timestamps must fall inside the tariff interval.
   A discounted cache rate requires an explicit split. Retained evidence
   outlives the short-lived model observations.
5. A signed archive scan can recover a forecast when the gateway retains a
   positive request ledger amount under a different trace ID. If the original
   logical log is missing, the scan also requires an independent reported
   usage row on the same key and model plus Lord's recorded backend identity.
   A missing admission, contradictory cache data, fallback, competing trace
   or ambiguous local receipt blocks this recovery. The scan never divides a
   monthly amount among requests. These estimates contribute to quoted
   amounts only. The existing LORD_ARCHIVE_LEDGER_ESTIMATES=0 switch disables
   this recovery.
6. Leave the remainder unknown. A session pin or token counters alone cannot
   identify the billing connection. Historical calls lacking evidence stay
   incomplete even after the registry gains a new price.

No forecast modifies a ledger entry, user quota, invoice or recorded margin.
The projected total requires complete coverage and no overriding invoice.
Missing payment fees keep both margins pending even if the model cost is
known. The API returns costs and margins in microdollars, with per-group
`quoteNanoUSD` in nanodollars. Unavailable totals are null.

### Historical routing comparison

In **Operations & quality → Routing simulator**, select a plan, channel,
workload and enabled candidate route. The read-only comparison takes up to
5,000 recent calls from 14 days. It excludes pinned accounts and unclassified
tasks. The direct-route comparison covers only calls that would move.
The per-model history includes unchanged routes and separates recorded,
router-quoted, tariff-estimated and unknown calls.

Each eligible member of a freshly reported combo gets its own scenario for
the entire selected workload, including unchanged calls. Each row applies the
current connection rate to the same token counts. The candidate subtotal
shows all covered calls. Savings use only pairs with costs on both sides.
Member rows are alternatives and must never be summed. The comparison makes
no model requests, predicts no traffic weights or fallback ordering, checks
no quota eligibility and never changes routing.

The performance panel's executor totals count each covered invocation once.
The separate cost per successful task includes reviewers and other calls on
fully covered jobs. Adding these two measures would duplicate spend.
