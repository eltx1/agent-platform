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
