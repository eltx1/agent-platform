# Lord AI documentation

Start with [the member guide in Arabic](lord-workspace.ar.md), [architecture](workspace-architecture.md) and [the operations guide](operations.md). The code and tests in the same revision are authoritative for available features. Check the gateway and receipts before reporting a production change.

For release acceptance, start with [the platform test matrix](acceptance.md) and [the private-account test sequence](operations.md#repeatable-acceptance-on-a-private-account). Use the [Android release guide](../mobile/README.md#lord-ai-android-release) for the current package, build inputs and signature checks.

## Administration and release planning

- [مراجعة المنصة وخطة التوسع والقبول](lord-platform-review.ar.md)
- [Cost, profit and protected quotas](finance-center.md) · [Model Benchmark Lab](benchmark-lab.md) · [Member workspace checks](workspace-refinements.md)

## Product and integrations

| Area | Guide | Implementation |
| --- | --- | --- |
| My assistants | [الملفات والصلاحيات والمتابعة](custom-agents.md) | [Profiles](../lib/custom-agents.mjs) · [Runtime policy](../lib/assistant-policy.mjs) |
| Skills Marketplace | [التصنيفات والأمثلة والتقييمات](marketplace.md) | [Library](../lib/skill-library.mjs) · [Discovery](../public/skill-tools.js) |
| App connections | [الخدمات والصلاحيات وإعداد الخادم](app-connections.md) | [Google session](../public/google-session.js) · [Grants](../lib/work-sources.mjs) · [Provider reads](../lib/app-connections.mjs) |
| Interactive apps and Transform | [Preview, versions and output formats](interactive-studio.md) | [App schema and renderer](../public/interactive-app.js) · [Arabic audio](../lib/arabic-voice.mjs) · [Server conversions](../lib/transform.mjs) · [Browser exports](../public/transform.js) |
| Lord Apps | [دليل الأدوات والملفات](lord-apps.ar.md) · [Acceptance cases](acceptance.md#lord-apps) | [Catalog](../public/lord-apps.js) · [Local transforms](../public/app-lab.js) · [Word translation](../public/translate-doc.js) |
| Task Center and concurrency | [Independent work, plans and budgets](concurrent-tasks.md) · [المهام والتحكم](lord-workspace.ar.md#متابعة-التنفيذ-واستلام-المتصفح) | [Task Center](../lib/task-center.mjs) · [Admission](../lib/parallel-jobs.mjs) · [Controls](../lib/task-controls.mjs) |
| Verification and recovery | [Output review](agent-verification.md) · [Recovering safely](recovery.md) | [Worker](../lib/agent-jobs.mjs) · [Checkpoints](../lib/agent-checkpoints.mjs) · [Verification](../lib/agent-verification.mjs) |
| Projects and conversations | [Project memory and repeatable tasks](lord-workspace.ar.md#تكملة-مشروع-أو-إعادة-تشغيل-مهمة) | [Project Brain](../lib/project-brain.mjs) · [Conversations](../lib/conversations.mjs) · [Temporary Chat](../lib/chat-extras.mjs) |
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
| On-device transcription | [Model delivery, limits and diagnostics](on-device-speech.md) · [Licenses](speech-licenses.md) | [Audio preparation](../public/offline-speech.js) · [Worker](../public/transcription-worker.js) · [Delivery](../lib/speech-delivery.mjs) |
| Voice and media | [Talk and media](lord-voice-media.ar.md) | [Media controls](../public/creative.js) · [Talk](../public/voice.js) |
| Inference and costs | [Routing](intelligent-routing.md) · [Rates and accounting](model-accounting.md) | [Model policy](../lib/ai-control.mjs) · [Cost calculation](../lib/model-cost.mjs) |
| Ads and memberships | [Activation](ads-activation.md) · [Product settings](../README.md#product-configuration) | [Admin](../public/ai-admin.js) · [Quotas](../lib/token-budget.mjs) |
| Social, private messages and wallets | [Product overview](../README.md#social-and-private-work) | [Web routes](../server.mjs) |

## Deployment and support

- [Mobile builds, signing and publication](../mobile/README.md) and [Social video storage](../integrations/cloudflare/README.md) have separate prerequisites.
- [Release verification](release-receipt.md), [operations](operations.md), [monitoring](monitor.md) and [worker rollout](agent-worker-rollout.md) cover different parts of a release.
- [Host pilot](tenant-host.md) and [pilot walkthrough](tenant-pilot.md) describe the original single-owner installation. For an existing shared installation follow the [operations guide](operations.md).
- [Domain migration](lordai-cutover.md) and [earlier roadmap](product-plan.ar.md) are historical records. A feature in a roadmap does not imply that a provider, account or plan has it enabled.
