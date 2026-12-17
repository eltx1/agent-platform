# Seller file activation on Lord AI

The web release exposes managed files at the application origin. Legacy OVH Nginx configurations route both files to WordPress until an operator activates the seller locations. The release synchronizer never runs this helper.

1. Verify the reviewed release SHA, the running web service, and the exact current include at `/etc/nginx/lordai-platform.locations`. Save a separate copy of the public seller files. Treat any HTML or redirect from the old app URL as an unverified source. The helper accepts the legacy app redirect only if it points exactly to `https://blog.lordai.net/`. It never follows that redirect. Never paste HTML into either editor.
2. Stage the reviewed helper in a root-owned directory outside the release tree. Compare its checksum to the reviewed revision. Preview the exact change with `bash /opt/agent-platform/activate-sellers.sh --preview /etc/nginx/lordai-platform.locations`. Only the seller locations should differ. Keep seller edits paused during activation.
3. After web promotion run `sudo bash /opt/agent-platform/activate-sellers.sh --apply "$RELEASE_SHA"` with the full 40-character commit ID. The helper takes the deployment lock, checks the active revision and local HTTPS host, saves the include and preflight responses in a private directory under `/var/backups/lord-sellers.*`, tests Nginx, reloads gracefully and verifies both files. It restores the original include on failure unless another operator edited it. Keep the printed directory for recovery.
4. Compare the public HTTPS responses to the verified origin. The web URL keeps the original WordPress text until a managed version is published. A missing app file gives a plain 404. If an existing app file has valid sellers, import and verify the exact same text first. The helper stops on differing records. After activation, use **Admin → Ads → Seller files** to inspect, edit and verify each public copy. Restore in **History** reverts both files and placement settings together. Check CDN caches if public and origin copies differ.

Before requesting traffic, verify the Google Ad Manager network, authorized publisher ID and seller relationship. Use the network's actual unit paths, native app IDs and consent configuration. Publish app seller records at the developer domain linked in the store listings. Confirm crawler status in Ad Manager and validate native builds with test inventory. Saving settings alone cannot verify Google approval or live fill.

## Move an unchanged legacy web file into the console

If the origin uses a private certificate, verify the server certificate and hostname independently. Set `CURL_CA_BUNDLE` only for that activation command to the trusted PEM path. Keep TLS verification enabled.

Use the console's import and review flow for routine changes. For an untouched inventory v1 with an existing app file and no managed web file, an operator can migrate the identical text from the activation backup. First compare the SHA-256 of `old-ads.txt`, `live-ads.txt` and a fresh verified HTTPS response. Stop on any difference. Run the CLI as the web service user, supplying the original digest and the live copy on stdin. Use the full path to the reviewed release.

```sh
node lib/import-web-sellers.mjs --check "$DB_PATH" "$ORIGINAL_SHA256" < live-ads.txt
node lib/import-web-sellers.mjs --apply "$DB_PATH" "$ORIGINAL_SHA256" < live-ads.txt
```

The check opens the database read-only. Apply rechecks eligibility under a write lock, preserves every byte, copies placement settings and app records unchanged, and records an audited v2. Verify both public files against the origin. Restoring v1 returns web serving to the legacy fallback until the next web file publication. A Cloudflare challenge in the cookie-free public check leaves the saved file untouched. Inspect the crawler's own status in Ad Manager before drawing conclusions about Google access.
