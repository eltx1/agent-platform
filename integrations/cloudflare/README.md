# Social video delivery on Cloudflare

Browser uploads use a presigned, create-only PUT to a private R2 bucket. The release's systemd worker claims jobs from SQLite, verifies the source size and ETag, remuxes H.264/AAC into a canonical fast-start MP4, decodes the result, and verifies the playback object in R2. Publish can attach only a ready object owned by the author. The current profile accepts one video per post, up to 16 MiB and 120 seconds. This release uses single PUT and byte-range MP4 playback.

## Staging acceptance — 10 December 2026

Release `09ba991` on OVH used the private `agent-platform-private-video` bucket and an object read/write key scoped to that bucket. Browser PUTs are allowed from `http://127.0.0.1:24417` for staging. The two-day expiry rule applies to `social/source/`. Playback objects are outside that rule.

| Check through the deployed API | Observed result |
|---|---|
| Prepare an upload while signed out | HTTP 401 |
| Preflight from the staging origin, then upload a generated MP4 directly to R2 | HTTP 204 with the expected origin, followed by HTTP 200 on PUT |
| Try to complete the upload from a second account, then complete it as its owner | HTTP 404 for the second account. The worker processed the owner's upload to `ready`. |
| Publish the video and retrieve it as the second member | HTTP 200 for the MP4. FFmpeg decoded the retrieved file. A request for bytes 0–31 returned HTTP 206 and 32 bytes. |
| Block the author and request the same video with the viewer's session | HTTP 404 |

To verify the public player, configure the chosen HTTPS application origin in the app and bucket CORS, then repeat the upload and playback in a browser and on Android and iOS. The staging check exercised the application delivery route. The optional edge Worker has its own deployment and verification steps below.

## Provisioning

1. Create a private bucket dedicated to this platform and environment. Keep public bucket access disabled. Create an R2 object read/write access key scoped to this bucket. Keep the bucket fixed for the lifetime of its media, or migrate objects before changing it.
2. Add `VIDEO_R2_ACCOUNT_ID`, `VIDEO_R2_BUCKET`, `VIDEO_R2_ACCESS_KEY_ID`, and `VIDEO_R2_SECRET_ACCESS_KEY` to the root-owned web environment on the application host. Keep secrets outside source control. Install FFmpeg with ffprobe and enable the release services using the repository's host installer. Existing installations also need the updated sync script, video unit and sudoers entries from `infra/install-release-service.sh`. Restart both application and video units after an environment-only change.
3. Apply a CORS policy to the bucket for the **exact application origin**. Example `cors.example.json` is in Wrangler's format. Replace the example origin. The signed PUT covers the content length set by the browser and the content type and write precondition headers. Do not add an upload proxy that drops or changes these headers.
4. Set an R2 lifecycle rule expiring **only** the `social/source/` prefix after two days as a backstop. Keep the `social/playback/` prefix subject to the application's ownership and retention logic.
5. For edge playback, copy `wrangler.example.toml` to your local Wrangler configuration. Set the exact application hostname, the matching zone and private R2 bucket binding. The application hostname must be proxied through Cloudflare. Set the same cryptographically random `VIDEO_EDGE_SECRET` (32 bytes or more) in the application environment and with `wrangler secret put VIDEO_EDGE_SECRET`. Deploy the Worker on the narrow media route. Keep application API routes outside that route. The Worker authorizes each request against the application, then streams from its R2 binding. Legacy SQLite clips pass through to their existing origin handler. The HTTPS origin fallback also authorizes and streams R2 bytes when the Worker is absent.
6. From the application origin, upload a small H.264 MP4, publish it and seek in the player. Check that unauthenticated upload and blocked viewers are denied, and hidden posts disappear from playback. Verify no request contains secret access keys or a signed playback URL. Confirm the worker unit consumes the job and the canonical object is present before declaring cloud setup complete.

The application reports uploads unavailable until configured. The worker exits cleanly when its R2 environment is absent. Restarting the web service does not lose queued jobs. An interrupted worker's lease expires after ten minutes. Successfully published media is preserved across releases, while the worker periodically removes expired unpublished objects.
