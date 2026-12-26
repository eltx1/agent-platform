# Agent result verification

OpenClaw owns the task, session, tools, approvals and execution. The jobs worker owns the transition from running to complete. On live tenant installations with CHAT_GATEWAY_URL and CHAT_GATEWAY_KEY configured, the worker reviews structured exports, controlled runs, long tasks, multi-line instructions, common English and Arabic task keywords and Python blocks. Short ordinary text requests can skip this gate. Chat and local reconciliation have separate paths.

## Delivery

1. Ask the permitted agent route for at most 40 requirements and optional Python assertions. Only the original instruction, direction, format and detected Python signatures enter this step.
2. Apply the same output cleaning as delivery. Validate requested strict JSON, read CSV, reopen supported generated archives and check member integrity. The isolated site browser opens the exported index over a temporary loopback server and checks the DOM and navigation target. The browser container has no external network or user profile.
3. Run a single supported Python block or requested JSON Python field with generated assertions through the existing restricted cell service. Cache only the exit state within this attempt. The runtime requires the completion marker after assertions. Neither stdout nor stderr is forwarded to the reviewer.
4. Send the final candidate, selected task reference, checks and requirements to a tool-free reviewer. Prefer the permitted chat route if the account has enabled token accounting and that route differs. Routing aliases may share underlying models. Each inference reserves and settles separately on the original task. Allow up to two audit passes, each with a 45-second gateway deadline, plus one planning call and at most one extra request for missing Python assertions.
5. Require one verdict per requirement and a verbatim supporting span for each pass. Apply at most one set of unique non-overlapping edits for failed items. Keep supporting text for passing items. Repeat checks and audit after changes. Never repeat an external side effect during repair.

A failed review leaves the job uncertain and prevents export. The run detail shows the review outcome. The database stores verdict flags and limited file, browser and Python evidence. It omits review prompts, assessor prose and code output. Live streaming is a draft until the worker commits the checked result.

## Limits and validation

Assessors may miss requirements or cite weak evidence. Python checks cover standalone code within the existing cell limits. UI exports are generated on demand. Browser checks cover packaged sites, excluding external deployments or authenticated pages. There is no automatic repository test runner, arbitrary file access, or replay of user-approved operations. The reviewer cannot infer success from claims about external work.

Run node --test test/agent-verification.test.mjs test/agent-runs.test.mjs and npm test. The isolated runtime workflow checks Chromium in the pinned Docker image and the host trial uses synthetic provider responses to check billing. Update the broker and worker together. If the browser service is absent, a site review fails closed.
