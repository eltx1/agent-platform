# Agent Platform

A web-first Arabic and English workspace with private Agent and Chat drafts, a deterministic list comparison tool, account sessions and a public Social feed. The product plan is in [docs/product-plan.ar.md](docs/product-plan.ar.md). The display name uses BRAND_NAME.

## Local development

Use Node 24. Run `npm test`, then `npm start`, and visit http://127.0.0.1:4173. No external packages or model charges are required. Set APP_ORIGIN to the exact browser origin if changing ports. SQLite stores this single-instance pilot under data/. Use a long SIGNUP_CODE for a private pilot. Passwords use salted scrypt; session tokens are hashed. Public posts are explicit and private work is scoped server-side to its owner.

Optional single-turn Chat sends a server-side request when CHAT_GATEWAY_URL (the internal completions endpoint), CHAT_GATEWAY_KEY, CHAT_MODEL and a positive CHAT_DAILY_TURNS are configured. Each account has a UTC daily pilot turn cap with an atomic admission record and retry deduplication. An ambiguous provider error stays reserved for review. The integration test uses a local stub. Without configuration, prompts are stored as drafts. Agent freeform prompts are drafts until the isolated runtime adapter is enabled. The comparison tool executes on the server. Multi-tenant inference, commercial quota enforcement, browser handoff, financial accounts and public-launch moderation are future milestones. Keep this release private. The engine pilot is an isolated operator installation, separate from end-user tasks.

## OVH staging

The platform owns /srv/agent-platform, /etc/agent-platform and /opt/agent-platform. It uses a separate read-only GitHub deploy key, no inbound CI account, a release user and a separate web process user. The host pulls only the release/staging branch approved by CI. The release user may restart only the project web service. It cannot run Docker or alter engine configuration.

1. Inspect memory, disk, load and existing listeners on the intended host. Check that 24417 and 24128 are free. Confirm Docker with Compose is available and the host has room for the combined service limits and existing workloads.
2. As administrator, run infra/prepare-host.sh. Register the printed *public* key as a read-only deploy key on this repository. Keep the private half on the VPS.
3. From the reviewed revision run infra/install-release-service.sh as administrator. The generated invite code stays in /etc/agent-platform/web.env. Use a tunnel to port 24417 with the same local port, or set APP_ORIGIN before adding a public HTTPS reverse proxy.
4. Run infra/install-engines.sh as administrator. It installs versioned OpenClaw, OmniRoute and Redis with separate state and bounded resources. OmniRoute binds to loopback on 24128. OpenClaw is reachable only inside its private Compose network. The OpenClaw pilot has no browser, external tools or customer access. Provider credentials and multi-tenant connections are configured separately.
5. Verify the web /health endpoint, Compose health and the current release revision. Review running services after a restart. Previous web releases remain available for rollback. Back up the app database and engine state using a consistent snapshot before a schema upgrade.

The server-side release timer runs every two minutes. Back out a faulty change with a tested revert on main. The health gate restores the previous release if a new web process fails its check.
