# Workspace architecture

## Installation modes

Follow the [local setup](../README.md#local-development) for the first launch. Use a separate SQLite file and an explicit origin for each environment. The browser and worker import shared modules in `public/`. Ship them with `lib/` and the web entry point.

| Mode | Required components | What to verify |
| --- | --- | --- |
| Local workspace | Node 24 and a writable database directory | `GET /health`, registration, local calculations, saved drafts and CSV comparison. No external inference is assumed. |
| Chat integration | Protected `CHAT_GATEWAY_URL`, `CHAT_GATEWAY_KEY`, `CHAT_MODEL` and positive `CHAT_DAILY_TURNS` | Enabled route and account permission, request deduplication, usage and recovery on a dropped response |
| Legacy Agent broker | `AGENT_BROKER_URL` and `AGENT_BROKER_KEY` for the private broker. Enable `AGENT_EXTENDED_PROTOCOL=1` only with a compatible broker. | Draft versus submission, structured exports and worker restart as described in the [rollout](agent-worker-rollout.md) |
| Isolated pilot | A provisioned tenant broker, `LORD_PRIVATE_BROWSER=1`, `LORD_TENANT_OWNERS` containing allowed immutable UUIDs, and a distinct protected `LORD_TENANT_KEY` of at least 32 characters | Confirm the isolated runtime and private viewer. Previously enrolled owners cannot silently fall back to the shared broker. |
| All-owner live | Provisioned tenant services and relay, the isolation settings above with `LORD_TENANT_OWNERS=*`, `LORD_TENANT_LIVE=1`, matching protected credentials, web and a single external worker sharing `DB_PATH`, and configured inference routes | Host capacity, entitlement, token accounting, live owner isolation, review and [release receipts](release-receipt.md) |

For external dispatch set `AGENT_WORKER_MODE=external` in the shared environment and run `node lib/agent-worker.mjs` separately from `node server.mjs`. Use the same release and absolute database path for both. The all-owner setting enrolls accounts persistently. Provision the tenant, viewer and runtime first. See [routing](../lib/tenant-routing.mjs) and [operations](operations.md).

## Request path

1. The website and both WebViews load the same versioned client modules. The server authenticates a session, checks origin, resolves membership and feature access, and bounds input. Model and provider fields come from server policy.
2. For chat, the web server binds a native thread to the account. Existing OpenClaw threads retain their original roles. The dialog role excludes workspace bootstrap and tools. The first native message can receive a limited history on migration. Subsequent turns reuse the native session.
3. For agent work, the web process stores a task, request ID, owner and immutable inputs in SQLite. The external worker claims a job only after checking its current grants. Approval, stop and resume apply to the current attempt. An ambiguous finish requires review before another attempt.
4. The broker leases the owner's isolated workspace. A browser, Talk, repository, research or text lease can require a different configuration. A warm request never sends a prompt. A model request passes the host policy, allowance reservation and local OmniRoute. Record a usage receipt before treating the response as billable.
5. The web service projects the owner's result. It masks internal identities, escapes source data, generates local exports, and exposes an exact result snapshot only after the owner confirms the preview.

## State and controls

| Surface | State and invariants | Regression checks |
| --- | --- | --- |
| Identity | Session cookies are HttpOnly and SameSite Lax. HTTPS deployments set Secure. Sign-ins store a coarse device family, timestamps and a token digest. Existing sessions expire on their prior deadline. | [Member expiry tests](../test/lord-workspace.test.mjs) |
| Personal workspace | Items are scoped to the owner and type. Updates require the displayed revision. A changed revision rejects stale saves, deletes and downloads. Each type has 60 slots. | [HTTP integration](../test/workspace.test.mjs) |
| Notes | New notes default to private. Enabled styles and preferences are general. Project and decision notes use the bilingual local ranking engine. Chat receives at most four notes and 1,200 serialized bytes. Native memory and project history have independent controls. | [Memory search](../test/memory-search.test.mjs) |
| Research | The account and the current session own one ten-minute evidence ticket. Only selected rows can reach synthesis. A fetched page is limited to a passage. Public-page restrictions apply before the native fetch. | [Evidence tests](../test/work-tools.test.mjs) |
| Teams | Each specialist has a dedicated OpenClaw role, session and signed turn. The lead synthesizes completed role outputs. Revocation and remaining quota are checked on each call. No general remote spawn endpoint is exposed. | [Parallel execution](../test/parallel-team.test.mjs) |
| Library | Built-in guides are versioned text. Admin-approved registry copies are pinned by publisher, version and digest. Membership, permissions and guide availability are checked before runs. Manual templates copy editable instructions only. | [Library checks](../test/skill-library.test.mjs) |
| Results | Links carry a random capability in the URL fragment. The reader removes it and fetches with same-origin proxy cookies. The public endpoint ignores login state. The database stores the digest and reviewed snapshot. Revocation blocks new retrievals. A visible reader polls every 45 seconds. [Studio sharing](studio-sharing.md) covers editing and deletion. | [Sharing and exports](../test/workspace.test.mjs) |
| Performance | Anonymous timings retain operation, timestamp, duration and success for 30 days. Other metrics derive from job transitions, reservations, chat output and ledger records. | [Stage metrics](../lib/stage-timings.mjs) |

## API map

The routes below require the current session except the public reader and the Android policy endpoint. Admin routes check operator identity. POST bodies are JSON. Browser clients supply a fresh request ID for a new operation and reuse it for a retry of the same payload. Public links never identify a user by handle.

| Route | Purpose |
| --- | --- |
| GET /api/speech-assets/{name} | [Pinned transcription assets](on-device-speech.md) for one-shot browser workers. No media input. |
| POST /api/chat · GET /api/chat/status | Submit or check a metered turn by receipt |
| GET /api/conversation · POST /api/conversation/fork · POST /api/conversation/instructions | Inspect owned entries, branch at a selected turn or update personal instructions |
| POST /api/private-chat | Temporary text exchanges with usage accounting |
| POST /api/work · POST /api/agent/submit · POST /api/agent/reconcile | Save a draft, submit work or compare two CSV reports on the server |
| GET /api/agent/runs · GET /api/agent/run · GET /api/agent/stream | Owner list, detail including verification and the event feed |
| POST /api/agent/center · POST /api/agent/control | Task filters and notifications, review and attempt-bound controls |
| GET /api/agent/artifact · GET /api/agent/site-preview | Download the completed output or preview the exported site |
| POST /api/studio · POST /api/project-session | Workspace actions, project context and session controls |
| POST /api/browser · GET /api/creations | Private browser actions and the owner's generated media history |
| POST /api/message · GET /api/mobile/android | Send a private message or read the public device policy |
| GET /api/admin/operations · POST /api/admin/capacity-test | Queue, rollout and interface observations, guarded synthetic host checks |
| GET /api/admin/user-requests · GET /api/admin/android · GET /api/admin/ads | Member requests, device settings and advertising inventory |
| POST /api/account/sessions | List device families or revoke other sessions with confirmation |
| POST /api/custom-agents | [Versioned profiles](custom-agents.md), explicit tool choice, selected extracts, task history and scoped follow-ups |
| GET /api/studio-app | Authenticated, origin-isolated [interactive preview](interactive-studio.md) with a per-response script nonce |
| POST /api/lord | Convert reviewed text with transform, check transformSupport, list, search, read, save, delete, recent, result, estimate, share, shareDraft, links and revoke |
| GET /api/lord/file | Download an owned draft using its id and revision |
| GET /api/shared-result | Read-only HTML viewer on the application proxy. The link key stays in the fragment until the viewer reads it. The legacy blog must never receive a redirect for this path. |
| POST /api/public-result | Validate the capability before any account lookup. Ignore same-origin cookies. Return result and expiration, plus a format for saved Studio revisions |
| POST /api/work-tools | Search, fetch selected evidence, recall, [authorize a named app, read a snapshot](app-connections.md) and run with a reviewed ticket |
| POST /api/skill-library | Discover, inspect, request, install, [rate a version](marketplace.md), preview or run a guide, or start ACP |
| POST /api/admin/skill-library | Review, approve, revoke, publish, list shared guides or unpublish |
| POST /api/workflows | Create, inspect, approve or cancel staged work |
| POST /api/code/python | Run code in the configured isolated Python runner |
| GET /api/admin/ai | UTC monthly ledger, stage timing, plans, access rules and routing comparison |

## Live routing evidence

- In the admin AI report select the UTC month and compare the current chat and agent aliases with signed use. An overlap can reflect a changed rule or a specific account override. Separate aliases can still select the same upstream provider. Verify membership, order, weights and provider health in the private router. The live one-hour and 24-hour counts are independent of the selected month. A call off the current plan route may reflect a rule change or override. A window with a missing channel cannot prove separation.
- For a read-only check inside the running OmniRoute container, pipe the reviewed `lib/operator-routing.mjs` to `node --input-type=module - inventory` on stdin with its existing local configuration. This signs in on the container loopback, reads the two combos, and prints strategy, entry and connection-pin counts, shared direct model count and whether the first entries coincide. No key or session value should appear on the command line. Nested entries and failovers require separate provider evidence.

## Local verification

Use Node 24, FFmpeg, ffprobe and Python 3. Run the following from the repository root.

```sh
npm test
python3 test/engine_sync.py
node --test test/lord-workspace.test.mjs test/skill-library.test.mjs test/work-tools.test.mjs test/workspace.test.mjs
```

For the browser suite use the installed Chromium path in CHROME_BIN and the Playwright version pinned by [Workspace checks](../.github/workflows/check.yml). The agent browser fixture owns its temporary database and mock upstream. The [isolated runtime job](../.github/workflows/tenant-check.yml) runs real gateways and synthetic upstream responses on a disposable Linux runner. It requires rootless Docker and delegated controls. Keep fixture setup and all fixture quota changes off production hosts.
