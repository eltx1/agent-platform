# Isolated Lord AI runtime pilot

The web, worker and broker switches ship disabled. The normal web release does not install a broker, viewer, container image, storage policy or network policy. Keep this work on a disposable host until operator approval and all live checks are complete. Never use customer sign-ins during acceptance.

## Runtime boundary

- The web app gets the owner from the authenticated session. The worker gets the same immutable ID from its queue. No client-supplied path, workspace ID, broker URL or Chrome command is accepted.
- The isolated broker owns one active environment. Each owner has a distinct Docker volume for OpenClaw state, a browser profile and downloads. A waiting owner may replace an idle agent. A running task or a private viewer cannot be evicted to serve another owner.
- Private sign-in marks a durable pause, stops the gateway and starts a separate Chromium desktop with no model key, gateway state or agent process. Only one viewer can consume a 45-second ticket bound to the current account and session. The viewer transports keyboard and screen data through the web server and broker. It is not end-to-end encrypted against the host. Do not enable request capture, session recording, clipboard sharing or key logging.
- Stop closes the environment. Closing the viewer keeps the pause. Disconnected environments stop after five minutes idle. Connected private sessions have a 15-minute limit. Resume closes the desktop and permits future tasks to use the signed-in profile. Never resume with sensitive tabs open.
- Deleting browser sessions stops the environment, removes the owner profile volume and leaves the agent paused. Downloads, task results, provider-side authorizations and pre-existing backups are separate. Deletion is not remote logout or secure media erasure.

## Staging prerequisites

1. Use a dedicated unprivileged service account and rootless Docker with working resource limits and storage quotas. Put the runtime database and Docker data on the same quota-controlled filesystem. Keep at least 8 GiB in reserve. Run only one broker. Never mount a Docker socket into a tenant or the web app.
2. Build the image using `docker build -t lord-tenant:2026.12.6 infra/tenant`. Set LORD_CHROMIUM_POLICY to the pinned Playwright seccomp profile verified by the tenant workflow. Keep Chromium sandboxing active. Provision isolated networks `lord-agent-egress` and `lord-private-egress`. Enforce outbound restrictions at the network boundary, including host, metadata, IPv6, internal destinations and cross-tenant access. Separate the model connection from manual browsing. Network names alone do not enforce a policy.
3. Start with `infra/tenant/openclaw.example.json`. Configure only a scoped model route to a test provider, the platform model and approved test browser destinations. Never copy the existing shared gateway directory or its login state. The example contains no provider credentials. Keep the template read-only and outside the release tree.
4. Install broker.mjs and its tenant directory together. Set LORD_RUNTIME_MODE=tenant, LORD_RUNTIME_DIR to a private durable directory, LORD_TENANT_CONFIG to the dedicated template, DOCKER_HOST to the rootless socket and BROKER_KEY through the service environment. Set LORD_RUNTIME_NETWORKS=provisioned only after verifying network isolation. Confirm the broker has exclusive access to its store, cannot access the host daemon, and rejects the legacy route when isolated.
5. Install a reviewed noVNC browser distribution with core/rfb.js and vendor/ in a read-only directory. Point LORD_NOVNC_ROOT there. Use the dedicated test web and worker with LORD_PRIVATE_BROWSER=1, matching AGENT_BROKER_KEY and AGENT_BROKER_URL pointing to the private loopback broker. Apply the HTTPS viewer routes on the test host, check Nginx syntax and confirm WebSocket upgrades are allowed. Verify the browser sandbox stays enabled.
6. Verify actual test-provider execution and viewer access from two accounts, two tabs and a newly revoked session. Use a synthetic login, close sensitive tabs, resume and verify only that owner retains the test login. Check same-name downloads, reset, storage limits, idle stop, restart during pause, denial without quota usage, recovery from capacity exhaustion and loss of the broker. Inspect real memory and disk usage under load before expanding capacity.

## Rollback

Disable admission, close viewers, drain calls, stop isolated containers and keep storage and pause records intact. Keep affected owners paused. Do not automatically redirect their jobs to the shared gateway. Revert the web UI only after confirming the runtime is no longer serving traffic.
