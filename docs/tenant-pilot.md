# Lord AI private workspaces

This document records the initial single-owner pilot. For a shared live host use [installation modes](workspace-architecture.md#installation-modes), the [operations guide](operations.md) and the [release receipt](release-receipt.md).

The pilot is off by default. A web release alone cannot install the runtime. Keep this on disposable machines until host policy, account-level acceptance and operator approval are complete. Use synthetic logins only.

## What each control guarantees

| User need | Implementation in this branch | Acceptance check |
| --- | --- | --- |
| Separate OpenClaw environments | The web session and the job owner supply an immutable user ID. A single broker maps its hash to one owner's OpenClaw volume. Each launch uses a fresh gateway token and loopback inside the container, with no published ports. | Dispatch the same input as two owners, swap their execution order and check the state volume and result owner. Disable the pilot and verify neither migrated owner can reach the shared agent. |
| Persistent browser | Both container types run the same Chromium wrapper and virtual display backend. A private profile volume contains cookies and site databases. Browser sync, autofill and password saving are disabled. | Set a persistent synthetic HttpOnly cookie, local storage, IndexedDB and Cache Storage at one origin. Move between agent and private use, restart and check both owners. Sites control their own expiry and session-only cookies may expire on close. |
| Separate files | Each owner has a downloads volume distinct from the profile and agent state. The private desktop never mounts agent state. | Download the same filename with different contents in two accounts. Verify both after a restart and a profile reset. Confirm host disk quotas separately. |
| Stop observation during sign-in | Private sign-in durably pauses future tasks, stops the agent container and boots a separate desktop without OpenClaw, model credentials or debugging access. Busy tasks must finish before this succeeds. | Try another job, a different login, a stale tab and an expired viewer ticket. Verify the gateway is absent while the desktop is running. Revoke the initiating login and verify the viewer disconnects. |
| Delete all local browser sessions | After confirmation the broker stops the environment, verifies the local volume name, labels and backend and removes this owner's profile. The pause stays in force. | Reopen as a guest. Verify the other profile, both downloads and original task state survive. A failed removal must never be reported as a successful reset. |
| On demand and idle sleep | One active slot at a time. Idle agent containers can be evicted for a new owner. Active tasks and connected private leases cannot. Agent idle time starts at completion, with a five-minute timeout and a ten-second cleanup sweep. | Exercise simultaneous launches, timeouts, boot and stop errors, restart and termination during a task. Measure peak RAM, disk pressure and cold-start time on the target host. |

## User interaction and limits

Start **Private sign-in** before entering credentials. Wait for the live desktop and the agent-stopped message. This is an explicit handoff. It does not detect password fields on arbitrary pages. Never paste credentials into a task or chat. The viewer relays the screen and keystrokes through the Lord web server and broker. The host is trusted. Keep screen recording, request capture, key logging, clipboard sharing and sensitive header logging disabled.

One 45-second HttpOnly ticket and a separate proof in the initiating tab authorize one connection. The web server checks origin, account, active session and proof. Signing out or changing accounts closes the old viewer. Session expiry is rechecked every three seconds. A private lease lasts five minutes, renewable explicitly up to fifteen minutes total. Status checks, open sockets and keystrokes do not extend it. Closing the viewer leaves the agent paused. Stop closes the environment. Resume requires confirmation and allows the next task to use signed-in sites. Close sensitive pages first.

Deletion covers the local profile. It does not revoke an external account, remove files, erase a task history or purge backups. Provide provider-side logout separately if required. No guarantee of secure media erasure is implied.

## Pilot settings

| Process | Settings |
| --- | --- |
| Dedicated broker | Set `LORD_RUNTIME_MODE=tenant`, `LORD_TENANT_KEY`, `LORD_RUNTIME_DIR`, `LORD_TENANT_CONFIG`, `LORD_CHROMIUM_POLICY` and a local rootless `DOCKER_HOST` socket. Set `LORD_RUNTIME_NETWORKS=provisioned` only after verifying egress rules. It listens on loopback port 24191. Omit `BROKER_KEY` and `GATEWAY_TOKEN`. |
| Web and external worker | Set `LORD_PRIVATE_BROWSER=1`, the matching `LORD_TENANT_KEY` and `LORD_TENANT_OWNERS` to the exact same comma-separated list of immutable user UUIDs. Begin with a single test owner. An explicit `*` enrolls all existing and future accounts. Use a fresh high-entropy secret of at least 32 characters distinct from the legacy key. |
| Web only | Set HTTPS `APP_ORIGIN` and `LORD_NOVNC_ROOT` to a vetted, read-only noVNC directory with core/rfb.js and vendor/. Serve authenticated viewer assets and configure the HTTPS WebSocket route in the test vhost. |
| Existing agent service | Port 24190 and its own credentials remain separate. Shared routes apply only to accounts never enrolled. Normal text chat and the platform's existing artifact store are separate from the agent runtime. |

Only grant the tenant broker access to its dedicated daemon. The web app, worker and containers must never receive the socket. Run the broker as the owner of a private mode-0700 durable directory on the same quota-controlled filesystem as the dedicated Docker root. A local database lease prevents competing brokers from reclaiming containers. Use one broker for the entire daemon and one external worker for the app database. Stop old workers before enabling routing. Never run old binaries that ignore the enrollment table in parallel.

## Checks before activation

1. Build the pinned image with `docker build -t lord-tenant:2026.12.17 infra/tenant`. Install the broker and tenant directory together. Use the pinned Chromium seccomp policy verified in the tenant workflow. Keep browser sandboxing active. The pilot checks rootless Docker, systemd, cgroup v2 and effective in-container limits of 2 CPUs, 2560 MiB RAM, no extra swap and 384 processes. Enforce per-owner disk limits separately. The 8 GiB startup reserve check cannot prevent one download from filling the disk.
2. Provision two internal Docker bridges named `lord-agent-egress` and `lord-private-egress`. Only the matching managed proxy peer is accepted on each bridge, named `lord-agent-proxy` or `lord-private-proxy`. Empty bridges are suitable for offline experiments. Enforce and independently verify restricted egress, including DNS, host services, private addresses, metadata, IPv6, cross-owner traffic and separation of model and browsing routes. Checking bridge properties cannot prove proxy policy.
3. Configure a read-only test template starting from `infra/tenant/openclaw.example.json`. The example contains no provider. Wire a scoped model route for the platform agent, a separate browser proxy policy and approved synthetic destinations. Never clone the live gateway directory, customer profiles or production API credentials.
4. Run `npm test`, the desktop and mobile workflow, and the disposable runtime workflow. The latter uses real container images and local browser fixtures. It does not certify the target rootless daemon, network enforcement, provider execution, real noVNC client, production HTTPS proxy, storage quotas or mobile keyboard behavior.
5. Verify a full task with a test provider and two synthetic accounts in an isolated deployment. Check all rows above through the actual web app, including loss of the broker, logout in another tab, deletion failure and idle resource recovery. Jobs explicitly rejected before inference release their reservation. An ambiguous outcome stays uncertain and is never automatically retried on another gateway.

## Rollback

Disable new admissions, close viewers, drain jobs and stop the isolated broker. Preserve enrollment, volumes and pause records. An enrolled owner missing from the current list remains blocked from shared agent dispatch. Keep the routing-aware web and worker builds while any owner remains enrolled. Do not delete the enrollment table as a rollback procedure.

## Design references

- [OpenClaw trust model](https://docs.openclaw.ai/gateway/security) and [multiple gateways](https://docs.openclaw.ai/gateway/multiple-gateways)
- [OpenClaw browser profiles and handoff observation](https://docs.openclaw.ai/tools/browser/profiles)
- [Chromium user data directories](https://chromium.googlesource.com/chromium/src/+/main/docs/user_data_dir.md)
- [Docker volume lifetime](https://docs.docker.com/engine/storage/volumes/) and [rootless resource limits](https://docs.docker.com/engine/security/rootless/tips/)
- [OWASP WebSocket controls](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) and [noVNC client API](https://novnc.com/noVNC/docs/API.html)
