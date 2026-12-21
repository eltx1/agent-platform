# Operations and verification

## Release tracks

The stable runtime targets are [OpenClaw 2026.12.17](https://github.com/openclaw/openclaw/releases/tag/v2026.12.17) and [OmniRoute 3.8.55](https://github.com/cheaper-inference/OmniRoute/releases/tag/v3.8.55). Verify the latest stable tags against their publishers before changing pins. A release branch can precede a stable tag. The admin method inventory still uses the 2026.12.6 wire index v1 for compatibility. It is a subset reference, not a runtime version check.

| Stage | Evidence | Recovery |
| --- | --- | --- |
| Review | Workspace checks run tests, browser journeys, and the private engines. Infrastructure changes also exercise a disposable host, tenant and viewer. Mobile paths build Android and iOS separately. | Read failed steps. Reproduce deterministic failures. Retry an isolated timeout without weakening assertions. |
| Main | A successful promotion job moves the tested main revision into release/staging. Check the actual promoted revision if main advanced. | Keep the prior revision active while checks are pending. |
| Web and worker | In Work tools → Workspace → Workspace version compare the two build prefixes with the promoted revision. The worker waits for an idle boundary. | Inspect the [release receipt](release-receipt.md), web and worker services. Never replay an ambiguous paid turn to prove deployment. |
| Runtime | The OVH timer compares the staged revision with current before launching the reviewed shared upgrade. It checks image tags, host space and idle state, snapshots the old deployment and verifies the running services. | A busy or changing host can defer the update. Inspect the engine-sync journal and preserved recovery directory if the deployment rolls back. A failed revision is quarantined. |
| Authenticated test | In Workspace run Check my workspace. Read the gateway build. In Admin compare active aliases and actual ledger rows, check Talk, then use a private synthetic task. | A live web build alone cannot prove gateway or provider health. Check the router separately on the host. |
| Mobile | Check the Android and iOS workflow jobs and test downloads with each wrapper. | Build artifacts and store publication have independent approvals and credentials. |

For a stable upgrade, keep the OpenClaw pin identical in [Compose](../infra/compose.yml), [the tenant Dockerfile](../infra/tenant/Dockerfile), [runtime tag](../infra/tenant/docker.mjs), staging helpers, CI and their test fixtures. Run the complete host trial. The installed controller accepts reviewed image template changes only. Do not bypass the host review by editing a local template during deployment.

### Standalone admin storage

A running admin OpenClaw container can use the original named volume or the single private bind from `/opt/agent-platform/engines/claw-admin` to `/home/node/.openclaw`. The host controller validates the actual mount, its parents and the resolved Compose declaration before upgrading. A changed path, nested bind, writable ancestor or symlink stops deployment. Other bind mounts are unsupported. Docker and Compose must agree after recreation too. The admin directory stays in place. The protected backup covers the stopped service and failed migrations are kept separately during recovery.

This controller is intentionally host-owned. Review and test changes to `infra/engine-sync/images.py`, verify the reviewed digest on the host, keep the previous file and install the matching revision atomically in the controller directory. A web deploy alone cannot update it. Let the normal idle and recovery checks run. Verify both the admin container and a fresh member gateway.

## Cost and latency

- In the admin AI report select the UTC month and compare the current chat and agent aliases with signed use. An overlap can reflect a changed rule or a specific account override. Separate aliases can still select the same upstream provider. Verify membership, order, weights and provider health in the private router.
- A fresh untouched catalog can align the agent route only when both chat and agent aliases are visible on the active key. Existing administrator edits, overrides and disabled providers remain intact.
- The estimator takes up to 24 same-owner, same-route measurements, adds the current prompt and projects calls. The final amount depends on actual tokens. Price inputs are cents per million, ledger costs are integer microdollars. Unknown pricing remains unavailable. The optional target has no effect on admission.
- Distinguish queue wait, worker start to first reservation, gateway text, first web output and complete response. Report medians, p95 and sample counts. Compare prepared and cold requests separately. Never sum overlapping stage percentiles. Use the broker's lord-runtime-cold timing log to split preflight, volume, network, container, verification and gateway startup.
- The live broker allows 84 seconds from initial preflight for an isolated gateway to reach core readiness. This is a failure deadline. A ready gateway accepts work immediately. The Docker image check remains active, with a 30-second startup interval when both API versions support it. After successful use, a plain workspace can stay warm for ten minutes while a spare launch still fits. Extra network grants and unused prewarms retain their five-minute idle timeout. Private viewer deadlines are unchanged.
- For a test blocked by quota, open the authorized account in Admin → Members. Set **Extra tokens until reset** to the additional amount, review the resulting total and save. This value replaces the current supplement, expires at the next UTC plan boundary, and leaves the recurring cap, channel access and existing reservations in place. Enter zero to remove it early. Re-read the balance, resume the same attempt if safe and verify a single receipt. Never change a customer plan or purchase credit to clear a fixture.
- For suspected login loss compare the device family, cookie lifetime, server expiry and OAuth callback origin. Check the WebView cookie store across process restarts. Sign out the other devices only on the account owner's instruction.

## Smoke test checklist

1. Complete a fresh chat, then a follow-up that needs the first answer. Record input, output, time to first visible text and completion.
2. Run a tool-free agent task and inspect its timeline. Compare the last chat and agent receipts using the workspace check. Test a role-specific task in a second fixture account and verify cross-account reads fail.
3. Retrieve independent sources, fetch one selected passage and use two pages of a synthetic PDF. Check that reference numbers, dates and pages correspond to the evidence. Test an unavailable search provider separately.
4. Use two specialist roles plus the lead. Verify one receipt per completed role. Stop one branch in a fixture and confirm completed work survives resume.
5. Inspect a guide, test an unapproved release, revoke a test guide and verify a subsequent run is denied. Run each approval in a disposable Lobster workflow. Test ACP and Python separately.
6. Save a private note, edit, disable and delete it. Save an editable draft, verify download, then check a stale revision and another account are rejected.
7. Share only synthetic text. Open the generated link on the public origin as a guest. Check that `/api/shared-result` stays on the application host with no redirect and sends the key only in a same-origin POST body to `/api/public-result`. Browser cookies for the front proxy can travel normally. The route must omit account lookup and never issue a session. A proxy refusal should offer a retry, while a revoked link should show unavailable. Confirm no account or conversation appears. Revoke the link and verify the guest loses access. Leave real customer results private. Retire any earlier `/result` links and issue replacements from Studio. The legacy proxy can redirect those old paths to the blog.
8. For Talk, distinguish a service connection from microphone, speech recognition, inference and playback. Test images, video, linked services and native device handoffs only with configured test accounts and appropriate credits.
