# Lord AI

The primary application origin is https://lordai.net. The intended WordPress origin is https://blog.lordai.net. Set APP_ORIGIN and update Android and iOS builds for the canonical host. Keep the external application identifiers stable.

## WordPress migration sequence

1. Identify the active virtual host, web root, database, WordPress home/siteurl, multisite status, existing redirect rules, certificate coverage and scheduled writes. Save a recoverable database export and configuration backup outside the document root.
2. Provision DNS and TLS for the blog host. Test the origin for representative pages, media, feeds and the sitemap. Keep the old homepage available until the new origin is ready.
3. Use serialization-aware WP-CLI search-replace with a dry run. Scope the replacement to this site's tables and skip guid. Set both canonical WordPress URLs. Preserve uploads, permalink paths, query parameters and author, taxonomy and archive URLs.
4. At the old host, serve the platform and its explicit routes. Redirect former blog URLs directly to the matching URL on the blog with permanent redirects. Resolve path collisions explicitly. Keep the publisher ads.txt available on the appropriate host.
5. Verify TLS, canonical tags, robots, sitemaps, feeds, a legacy post with query parameters, embedded media, a missing article, and the application origin, signup, chat, agent and mobile manifest. Submit the new blog sitemap in Search Console when verified ownership is available.
6. If verification fails, restore the prior routing and WordPress URLs. Reconcile any new writes before restoring database data.

## Verification scope

The repository suite covers ownership, quotas, subscriptions, messaging, social, wallet accounting, agent job transitions and video permissions. Local browser journeys and CI cover interaction flows. Live ad delivery, external subscription settlements, device SDK rendering and store distribution require their respective integrations to be exercised independently.

## Production cutover, 11 December 2026

The apex serves Lord AI on the existing OVH origin. The separate proxied A record for blog.lordai.net points to that origin. The WordPress frontend uses a Cloudflare Origin CA certificate issued only for the blog. Its private key was generated on the VPS. The existing WordPress directory, MySQL database, file ownership and uploads were retained. No VPS reboot was needed.

The protected rollback directory is /var/backups/lordai-cutover. It holds the WordPress database export, file archive, original Nginx and application configuration, and pre/post-migration permalink inventories. Both archives passed their integrity checks. The serialization-aware replacements skipped GUIDs. The published-post ID list contained 2,618 entries before and after migration. Rank Math serves the blog sitemap at /sitemap_index.xml. WordPress serves RSS at /feed. The root ads.txt continues to return text on both hosts.

The versioned Nginx snippet is infra/lordai-locations.conf. The HTTPS application origin is configured in /etc/agent-platform/web.env. Changes to web code go through the CI-gated release ref. Nginx configuration is explicitly validated with nginx -t before a graceful reload. The host preserves the former WordPress route for individual slugs, archive pages, uploads, and query-style permalinks.

The release smoke check used an isolated temporary SQLite database with the live server-side AI configuration. Registration returned 200, Chat returned 201 and the correct arithmetic answer, the wallet returned 200, and a submitted Agent task reached complete with the correct answer. The browser opened both public hostnames and rendered Arabic Social navigation. Android and iOS builds passed. The mobile workflow produces a debug Android build and an unsigned simulator check. Live purchases, cash payouts, blockchain settlement, live ad fill, and store distribution have separate acceptance requirements.
