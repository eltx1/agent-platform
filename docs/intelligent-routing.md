# Intelligent routing

Lord classifies the current owner instruction locally before the initial quota hold. The chat relay revalidates the same category at dispatch. The agent worker records only the category alongside the existing task and resolves the current policy on each OpenClaw model call. A legacy task without a category keeps the base route. Vision and account pins take precedence. A rule never changes tool permissions, channel, token limits or plan. A disabled target falls back to the authorized base route. Provider failures within a group use OmniRoute's own fallback, without replaying a partially executed tool call.

Admin → AI → Intelligent routing maps a base alias and task to an enabled catalog entry. Select the base to reset. All plans using that base share the mapping. Use separate base aliases when plans need different pools. Maintain memberships and connection pins in OmniRoute. A new group is a snapshot, so review memberships after source pool changes. Keep review candidates disjoint from execution candidates. Account pins or unavailable chat access can prevent independent review.

Initial pools are curated shortlists, not a live leaderboard. Browser instructions precede code, then structured output, summaries, documents, deep reasoning and general chat. Explicit site output counts as coding. Review is a trusted internal verification phase only. Agent lightweight turns retain tool-capable candidates. Auto uses balanced scoring inside the shortlists. Latency, cost and correctness can vary.

## Deployment

The database migration starts with no routing rules. An operator can add mappings manually or stage the initial pools. For the pinned 3.8.55 storage schema only, run lib/operator-pools.mjs via node --input-type=module - stage on stdin inside the router container. This adds nine new rows atomically, preserves existing records, rejects name collisions and never edits API key grants. Check compatibility and source model lists before staging.

With the web service environment and identity, run node lib/operator-pools.mjs enable. It tests nine synthetic requests with the application key before committing any mappings. If any fails, the app remains on its base routes. Run live to recheck enabled plans and send the same probes. Probes generate ordinary provider usage, execute no generated code, and make no external tool calls. To roll back, select each base route in Admin. Disabling the nine new catalog entries also returns traffic to base routes.
