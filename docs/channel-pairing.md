# Private messages and node pairing

Open **Work tools → Workspace → Channels and devices**. The two sections have different permissions. The plan switch is **Channels and devices**.

## Direct messages to a draft

The optional Lord AI transport works without opening an OpenClaw port or sharing a gateway credential. On a configured service, select **Check connection → Create a 5-minute link code**. Open the bot from that panel. Send the displayed command privately from your own account, refresh the connection, verify the sender ID suffix and confirm. A one-time code can only be redeemed once and on its own service.

For the next 15 minutes send `lord task` followed by the draft in the same direct message. Refresh the connection. Review it in the task editor and submit it there to run a normal billed task through OpenClaw. Only the latest addressed draft is retained. Commands do not start models, send replies or publish anything. A different session of the same Lord AI account can disconnect the link but cannot read the draft or approve the sender. Select **Disconnect and clear draft** or send `lord disconnect` in the bot DM. The temporary code and draft use process memory. They expire automatically and disappear on restart. The messaging provider can retain its own records. Keep passwords and other credentials out of messages.

### Operator setup

Use a dedicated bot for this import path. Do not reuse a bot already receiving events elsewhere. Keep secrets in the web service’s protected environment. Never add them to the repository, agent prompts or a user’s browser.

* Telegram uses `LORD_TELEGRAM_BOT` (bot username without @) and `LORD_TELEGRAM_WEBHOOK_SECRET` (32–256 random URL-safe characters). Configure [setWebhook](https://core.telegram.org/bots/api#setwebhook) for the bot with the same secret_token, only message updates and the public HTTPS path `/api/integrations/dm/telegram`. The web process does not need a Telegram bot token. Disable the integration at the bot when decommissioning.
* Slack uses `LORD_SLACK_APP_ID`, `LORD_SLACK_TEAM_ID` and `LORD_SLACK_SIGNING_SECRET`. Configure Slack Events API for that installed app with the HTTPS path `/api/integrations/dm/slack` and only [direct message events](https://docs.slack.dev/reference/events/message.im/). The callback handles signed URL verification and checks the [raw-body signature and freshness](https://docs.slack.dev/authentication/verifying-requests-from-slack/). No OAuth user token belongs in the Lord form.
* Both routes require authenticated POST callbacks. Group messages, bots and unrelated text are ignored. Configure the reverse proxy to preserve the signature headers and request body. Do not log callback bodies or their headers. The callback and the member session must reach the same web process while the ephemeral link is active.
* Keep a missing service unconfigured. The panel shows **Setup required**. Test with an authorized test sender after enabling a service. A valid callback returns an acknowledgement even if its message was intentionally ignored. Verify the draft on the account, verify it is absent on another account, and try a second message after disconnect.

## Isolated OpenClaw gateway

**Check channels and devices** requests fresh native state from the signed-in member’s private runtime. The baseline tenant launch config has no Telegram or Slack secrets and no public pairing endpoint. A native bot must already be provisioned for this one owner, use the DM pairing policy and have working transport. A device must initiate a node-only request over an operator-provided trusted path to that same workspace. Do not expose the loopback gateway or distribute its token. No host firewall, bot installation or port binding changes occur from this panel.

* [Channel pairing](https://docs.openclaw.ai/channels/pairing) displays only pending Telegram and Slack DMs with an expiry and a recognized identifier. Verify the sender on the original service before accepting. A native approval permits ongoing DM access. It does not establish a command owner, link a profile or send an approval notification. A runtime stop is temporary. Revoking a previously approved sender requires the channel operator to remove that DM allowlist grant. The pinned gateway exposes pending-request dismissal but no per-sender revocation RPC.
* For [nodes](https://docs.openclaw.ai/gateway/pairing), match the displayed device ID suffix on the physical device. Initial approval grants only the node role. A separate capability review accepts only a status-only request. Requests including command execution, camera, location or any other unreviewed permission cannot be granted here. Reject the request and restrict capabilities on the client. **Revoke node pairing** uses the node-role removal RPC. Operator devices and role upgrades are outside this surface.
* Decisions use a one-time session ticket valid for two minutes. Each action re-reads the native state and compares the requested target, followed by a checked gateway receipt. After any failure inspect the gateway again before deciding whether to retry. Private browser use and active jobs can temporarily prevent inspection.
* The web service and host broker must both include these changes. A prior host revision cannot process the new requests. No unscoped fallback is sent.

The contracts are pinned to [the v2026.12.6 gateway handlers](https://github.com/openclaw/openclaw/tree/v2026.12.6/src/gateway/server-methods). Run `node --test test/native-pairing.test.mjs` for local boundary tests. These tests use fixtures and simulated signed callbacks. They do not connect a real bot or device.
