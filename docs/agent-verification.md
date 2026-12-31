# Agent result verification

OpenClaw owns the task, session, tools, approvals and execution. The jobs worker owns the transition from running to complete. On live tenant installations with CHAT_GATEWAY_URL and CHAT_GATEWAY_KEY configured, the worker reviews structured exports, controlled runs, long tasks, multi-line instructions, common English and Arabic task keywords and Python blocks. Short ordinary text requests can skip this gate. Chat and local reconciliation have separate paths.

## Delivery

For narrow contracts, mechanical evidence can resolve the result before planning. Examples include a verified tool-free [integer expression](../lib/integer-verification.mjs) with an explicit number-only constraint, a literal table that survives cleaning and workbook validation, and supported public page fields with fresh owner-scoped evidence. The original Agent request still runs. Other reviewed results follow these steps.

1. Ask the permitted agent route for at most 40 requirements and optional Python assertions. Only the original instruction, direction, format and detected Python signatures enter this step.
2. Apply the same output cleaning as delivery. Validate requested strict JSON, read CSV, reopen supported generated archives and check member integrity. The isolated site browser opens the exported index over a temporary loopback server and checks the DOM and navigation target. The browser container has no external network or user profile.
3. Run a single supported Python block or requested JSON Python field with generated assertions through the existing restricted cell service. Cache only the exit state within this attempt. The runtime requires the completion marker after assertions. Neither stdout nor stderr is forwarded to the reviewer.
4. Send the final candidate, selected task reference, checks and requirements to a tool-free reviewer. Prefer the permitted chat route if the account has enabled token accounting and that route differs. Routing aliases may share underlying models. Each inference reserves and settles separately on the original task. The standard policy allows two normal audits, one planning call and at most one extra request for missing Python assertions. The default deadline for each verification inference is 45 seconds. The operator can set the deadline and token ceiling per plan. Lower account limits and token availability still apply. See the additional bounded editor and reviewer calls below.
5. Require one verdict per requirement and a verbatim supporting span for each pass. By default apply one set of unique non-overlapping edits for failed items. Keep supporting text for passing items. Repeat checks and audit after changes. Never repeat an external side effect during repair.

A failed review prevents export. Review uncertainty leaves the job in Needs review. Quota exhaustion can pause it. The run detail shows the review outcome. The database stores verdict flags and limited file, browser and Python evidence. It omits review prompts, assessor prose and code output. Live streaming is a draft until the worker commits the checked result.

## Exact word counts

[The prose checker](../lib/word-target.mjs) applies to recognized standalone text requests for a single story, tale or essay with one explicit target between 10 and 4,000 words. Example requests include `Write a story in exactly 120 words.` and `اكتب قصة في ١٢٠ كلمة`. Attachments, follow-up directions, structured formats, quoted source work, approximate ranges and multi-line briefs should not be used to test this specific gate.

The checker counts contiguous non-whitespace spans in the cleaned output, including opening and closing markers. Arabic letter variants and punctuation do not split a word unless there is whitespace. For a recognized matching opening and closing instruction, those markers must survive revision. The report exposes the actual count and target. Verify the final count independently and read the story for continuity.

If the length misses the target, up to two tool-free editor calls may propose exact replacements. The worker accepts only unambiguous, non-overlapping spans and uses measured word deltas to select a subset. It does not truncate the story or fill the gap with repeated words. When proposals overlap, only a compatible combination can be used. The worker saves every improvement before requesting another pass. After an interrupted edit, a blank resume starts at the latest saved text. A mismatch after the bounded attempts blocks completion with `word_count`. A matching count still requires the ordinary content audit. A displayed count alone cannot certify the other requirements.

## Reviewer and page evidence

[The runtime](../lib/verification-runtime.mjs) shares a single fallback across an invalid review envelope and a selected alternate review route timing out or returning HTTP 404, 413, 422, 502, 503 or 504. Both attempts use the normal allowance and accounting rules. If relay receipts prove that the author used no tools and Python was checked independently, the reviewer sees `agentNoTools` alongside the Python result. This separates the two actors without exempting the code from testing or the answer from review. The fallback uses the permitted Agent route and its own allowance check. An explicit negative verdict, exhausted allowance or denied permission cannot trigger a retry for a more favorable grade. A fallback never dispatches the original task, reopens a page or replays a write.

A guided public read requires temporary evidence bound to the owner, task and approved address. Certain narrow heading and description questions can be checked directly against the approved page outline and text. Ambiguous content still requires review. The evidence is discarded when execution ends. Follow [recovery instructions](recovery.md) for expired proof, interrupted reviews and external effects.

## Limits and validation

Assessors may miss requirements or cite weak evidence. Python checks cover standalone code within the existing cell limits. UI exports are generated on demand. Browser checks cover packaged sites, excluding external deployments or authenticated pages. There is no automatic repository test runner, arbitrary file access, or replay of user-approved operations. The reviewer cannot infer success from claims about external work.

Run `node --test test/agent-verification.test.mjs test/agent-runs.test.mjs test/agent-checkpoints.test.mjs test/word-target.test.mjs` and `npm test`. The isolated runtime workflow checks Chromium in the pinned Docker image and the host trial uses synthetic provider responses to check billing. Update the broker and worker together. If the browser service is absent, a site review fails closed.

## Missing edits and result receipts

A strict JSON request with a single complete fenced JSON value can be repaired locally. The checker validates the interior without rewriting numeric values. Extra prose, other blocks and incomplete JSON receive no such treatment. The normal output filter, contract checks and audit still run.

A checkpointed text or CSV review may have complete coverage and explicit failed requirements but no suggested edits. A single metered editor request may then propose substitutions for failed requirements. The worker saves the request marker before inference. It never gives that editor tools, reference files or browser access. External approvals, page evidence, assistant tools, follow-up directions and selected references disable this fallback. All existing overlap, uniqueness, size and passing-evidence guards still apply. The changed result must pass a fresh review. If allowance or transport interrupts editing, recovery cannot start the fallback again from the same saved state.

The task center offers **Passed review** for completed work with a persisted positive verdict. Open **Review evidence** on a newly reviewed task to see relevant checks and download `lord-verification.json`. The browser hashes the visible result as UTF-8 and suppresses the receipt when content differs or Web Crypto is unavailable. The receipt contains the text digest, check time, passing count, repair flag and allowlisted evidence. Where applicable, each pair in `checkSpansUtf16` gives a zero-based start and length in UTF-16 code units. For repeated excerpts the first match is shown. A differently serialized export may have no offsets.

Treat this as an unsigned report about the result text. A model-supported excerpt does not certify a real-world claim. Check external actions at the relevant service. Edited files, regenerated workbooks or downloaded archives have their own byte representations. The receipt includes no output text, reviewer directions, title, account ID, access tokens or private reference.


## Bounded corrections and review recovery

The operator can choose zero to three post-audit correction rounds. More than one requires a checkpointed text or CSV task without outside actions, tool evidence, supplied references, code or a prose length contract. Each follow-up edit requires a strictly smaller subset of outstanding failures and no regressions. The last pass must always audit the full candidate. Zero disables post-audit edits. Separate mechanical fixes and the prose count check retain their own rules.

A separate job record stores a digest of the review attempt, stage and saved text together with its plan and evidence. Writes use a SQLite savepoint. A normal resume also binds an older draft to this record before queueing. If the saved material disappears or changes, the worker stops before opening another tool-enabled turn. This protects against an incomplete restore of one record. It does not authenticate a database controlled by an attacker. Explicit redirection or a rejected candidate can require a new task turn, still subject to the existing external-action review. Completion or cancellation clears the review material.

## Compare a downloaded export

Open Review evidence on a completed, reviewed result. Choose Compare a downloaded file and select the original TXT, CSV, DOCX, XLSX or site ZIP if offered for that result. The owner-only download handler can return a manifest for the same export. It contains the format, byte count, SHA-256 digest of the binary download and SHA-256 digest of the source text. File names, contents and local digests never leave the device.

The comparison requires a matching reviewed source, byte count and local digest. Editing the file, saving it again in Office, or changing the export generator can change the bytes. For research, the manifest distinguishes the original answer from the appended source list. The local digest covers the full download with its references, while the receipt covers only the original answer. Changing that source answer invalidates the comparison. Locally rebuilt documents and other transformed copies are separate exports. A match confirms byte equality to the current export of the reviewed text. It gives no assurance of an external transaction, a historical download or the truth of a claim. The portable JSON receipt still covers the reviewed UTF-8 text alone.
