# Model costs and operating margin

Open Admin → AI and choose a UTC month. All controls require an administrator.
The money figures use USD and do not change a member's quota.

- Enter USD per million input and output tokens to four decimal places.
  Cached input is optional. Leave it blank for a flat input rate. If cache hits
  have a separate rate, the response must report the split, including explicit
  zero. Missing or invalid splits keep the call unpriced.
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

### Variable route forecasts

Admin → AI also joins the chosen UTC month's ledger to the relay measurements
by the unique settled call ID. A positive router estimate covers only a call
without a recorded cost. Explicit zero tariffs and fractional rates take priority.
Route totals show the covered fraction. Estimates do not change past receipts,
user balances, or recorded margin. There is no extrapolation from recent averages.

The forecast combines priced costs and available estimates only when all costs
and receipts are accounted for and no invoice overrides the month. Counts of
remaining unknown calls exclude estimates. Open holds and missing receipts are
shown separately. The API reports forecast costs and margin in microdollars,
and per-group quoteNanoUSD in nanodollars. Unavailable totals are null.
