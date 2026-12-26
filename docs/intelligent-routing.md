# Intelligent routing

Lord classifies the current owner instruction locally before the initial quota hold. The chat relay revalidates the same category at dispatch. The agent worker records only the category alongside the existing task and resolves the current policy on each OpenClaw model call. A legacy task without a category keeps the base route. Vision and account pins take precedence. A rule never changes tool permissions, channel, token limits or plan. A disabled target falls back to the authorized base route. Provider failures within a group use OmniRoute's own fallback, without replaying a partially executed tool call.

Admin → AI → Intelligent routing maps a base alias and task to an enabled catalog entry. Select the base to reset. All plans using that base share the mapping. Use separate base aliases when plans need different pools.

## Live membership

OmniRoute 3.8.55 resolves native combo-ref steps in flatten mode on dispatch. The fast chat and summary profiles refer to the Chat catalog. Reasoning, coding, browser, document, structured output and lightweight tool use refer to the Agent catalog. The aliases are stable and contain no selection logic based on a model ID. Adding, replacing or removing members of those source combos requires no changes in Lord. A provider being connected alone does not authorize its entire inventory. Keep QA, paid and restricted credentials outside the eligible sources unless explicitly approved. Empty sources fail closed.

Profiles use the native Auto scorer, with task-specific adjustments to its balanced weights. Availability, connection limits, cooldown, tools, context compatibility, pricing, intent and performance telemetry are evaluated by the installed router. Cold models have less evidence, and a quality score is not a per-task benchmark. A temporary outage should not permanently remove a candidate.

A reviewer is selected from Chat minus Agent by case-insensitive provider/model ID, retaining complete step metadata. Three SQLite triggers on the router combos table refresh this derived list atomically on source edits. When no exclusive entry exists, a live Chat reference allows review without promising independent identity. Different aliases can point to the same upstream model. A disabled Chat channel or account pin can prevent independent review. Keep source catalogs flat and edit the sources rather than the derived groups. Check trigger compatibility on router storage schema upgrades.

## Deployment

Inside the pinned router container use node --input-type=module - with lib/operator-pools.mjs on stdin. For an existing v1 deployment use upgrade once. It checks all nine managed aliases, saves a private pre-upgrade backup in the router volume, then changes just the managed profiles and installs the reviewer projection in one transaction. A repeated upgrade refuses to overwrite a backup. For immediate reversal run rollback before any subsequent catalog edits. For an empty installation use stage instead.

Use the web service identity and environment for node lib/operator-pools.mjs live to verify enabled mappings and run nine synthetic requests. On a fresh install only, enable probes first and registers the mappings if all pass. Probes incur provider usage but never execute returned code or tools. Restore normal base traffic by resetting mappings in Admin.
