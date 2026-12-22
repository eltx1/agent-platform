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

### Variable route forecasts

Admin → AI also joins the chosen UTC month's ledger to the relay measurements
by the unique settled call ID. A positive router estimate covers only a call
without a recorded cost. Explicit zero tariffs and fractional rates take priority.
Route totals show the covered fraction. Estimates do not change past receipts,
user balances, or recorded margin. There is no extrapolation from recent averages.
If an older telemetry table lacks the estimate column or a single-column
primary key on the work ID, reporting omits estimates and retains ledger totals.

The forecast combines priced costs and available estimates only when all costs
and receipts are accounted for and no invoice overrides the month. Counts of
remaining unknown calls exclude estimates. Open holds and missing receipts are
shown separately. The API reports forecast costs and margin in microdollars,
and per-group quoteNanoUSD in nanodollars. Unavailable totals are null.

### Direct-route references checked 2026-12-22

These public Standard API rates are USD per million text tokens for requests up
to 272,000 input tokens. They apply only if the named model and billing terms
match the provider receipt. They do not establish which target handled a call.

| Direct model | Input | Cache read | Output | Write 30 min | Write 12 h |
| --- | ---: | ---: | ---: | ---: | ---: |
| [openai/gpt-6-luna](https://developers.openai.com/api/docs/models/gpt-6-luna) | 0.10 | 0.01 | 0.50 | 0.125 | 0.25 |
| [openai/gpt-6.2-astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra) | 8.00 | 0.40 | 40.00 | 10.00 | 20.00 |

Above the threshold, these Standard input and cache rates double and output
rates increase by 50% for the entire request. Check [processing tiers](https://developers.openai.com/api/docs/pricing)
and [write retention](https://developers.openai.com/api/docs/guides/prompt-caching)
before using a fixed rate. For example, at 10,000 input tokens including
2,000 cache reads, 1,000 output tokens and no writes, the short Standard
costs are $0.00132 for Luna and $0.10480 for Astra.

Never copy a target's price onto the `chat` or `agent` combinations. Their
order and fallback targets are controlled in OmniRoute. Require the appropriate
NVIDIA contract for [Kimi](https://build.nvidia.com/moonshotai/kimi-k3_1-pro/build)
and [Nemotron](https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b).
For `agy/` aliases, check the connected account's terms before treating them
as metered Gemini API requests.
