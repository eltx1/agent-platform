# Lord AI documentation

Start with [the member guide in Arabic](lord-workspace.ar.md), [architecture](workspace-architecture.md) and [the operations guide](operations.md). The code and tests in the same revision are authoritative for available features. Check the gateway and receipts before reporting a production change.

For release acceptance, use [the private-account test sequence](operations.md#repeatable-acceptance-on-a-private-account). Use the [Android release guide](../mobile/README.md#lord-ai-android-release) for the current package, build inputs and signature checks.

## Product and integrations

| Area | Guide | Implementation |
| --- | --- | --- |
| Workspace tools | [Feature map](openclaw-features.ar.md) · [OpenClaw work](openclaw-work.ar.md) | [Studio](../public/studio.js) · [Workspace](../public/lord.js) |
| Studio and sharing | [Editing, guest access and revocation](studio-sharing.md) | [Guest view](../public/result.js) · [Previews](../public/studio-preview.js) |
| Account and devices | [Member sessions](lord-workspace.ar.md) · [Google login and enrollment](google-signin.md) | [Registration switch](../lib/registration-policy.mjs) · [Session lifecycle](../lib/member-sessions.mjs) |
| Latency | [Cold-start diagnostics and benchmark](cold-start.md) | [Timing report](../lib/stage-timings.mjs) · [Workspace preparation](../public/workspace-preparation.js) |
| Research | [Web, files and research](openclaw-research.ar.md) | [Search](../lib/work-research.mjs) · [Evidence](../lib/work-tools.mjs) |
| Teams | [Parallel tasks](parallel-team.ar.md) | [Signed turns](../lib/team-turns.mjs) · [Native calls](../infra/tenant/native-work.mjs) |
| Memory | [Search semantics](memory-search.ar.md) | [Ranking](../lib/memory-rank.mjs) · [Personal items](../lib/personal-memory.mjs) |
| Skills and coding | [ClawHub and ACP](skills-acp.ar.md) · [Agent tools](agent-tools.md) | [Review](../lib/skill-library.mjs) · [Native skills](../infra/tenant/native-skills.mjs) |
| Multi-stage work | [Lobster](lobster-workflows.md) | [Workflow state](../lib/workflows.mjs) |
| Connected services | [Channels and devices](channel-pairing.md) | [Delegated sources](../lib/work-sources.mjs) · [GitHub](../lib/github-workspace.mjs) |
| Voice and media | [Talk and media](lord-voice-media.ar.md) | [Media controls](../public/creative.js) · [Talk](../public/voice.js) |
| Ads and memberships | [Activation](ads-activation.md) · [Product settings](../README.md#product-configuration) | [Admin](../public/ai-admin.js) · [Quotas](../lib/token-budget.mjs) |
| Social, private messages and wallets | [Product overview](../README.md#social-and-private-work) | [Web routes](../server.mjs) |

## Deployment and support

- [Release verification](release-receipt.md), [operations](operations.md), [monitoring](monitor.md) and [worker rollout](agent-worker-rollout.md) cover different parts of a release.
- [Host pilot](tenant-host.md) and [pilot walkthrough](tenant-pilot.md) describe the original single-owner installation. For an existing shared installation follow the [operations guide](operations.md).
- [Domain migration](lordai-cutover.md) and [earlier roadmap](product-plan.ar.md) are historical records. A feature in a roadmap does not imply that a provider, account or plan has it enabled.
