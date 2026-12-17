# Operator alerts

Open **Admin → Alerts**. The server checks every 15 seconds when `PLATFORM_ADMIN_ID` is configured, even with no admin page open. Automatic tenant checks require the all-account live runtime. Outside that deployment the dashboard covers application errors and recent uncertain agent outcomes only.

| Signal | Default trigger | Operator response |
|---|---|---|
| Isolation | Any enrollment gap or missing registration trigger | Review account coverage immediately. Check automatic enrollment before resuming dispatch. |
| Worker | Missing or stale heartbeat twice | Check the worker service and its heartbeat under Operations. |
| Broker | Runtime capacity unavailable twice | Check broker health and its local connection. Missing readings keep existing CPU and RAM alerts open. |
| Telemetry | Failure to read operating state | Check admin configuration and service access to the database. |
| CPU | Sustained pressure indicated twice | Review concurrent work in Operations. |
| RAM | Less than 1536 MiB available twice | Check host memory and competing services. |
| Queue | Longest eligible wait reaches 300 seconds | Check host capacity and worker health. Deliberate dispatch pauses and private login waits are excluded. |
| Errors | At least 5 HTTP 5xx responses or streamed chat errors in 60 seconds | Check application and provider health. This counter starts fresh on web process restart. |
| Unconfirmed results | At least one uncertain agent outcome in the last hour | Check the result before retrying. Expiry of the alert window does not confirm execution. |

Queue, RAM and error thresholds are editable. An acknowledgment marks an alert as reviewed. It never cancels or replays a task. Observing a normal reading closes the incident. A recurring fault then opens a new one. Each incident contains a fixed signal, severity, numeric reading and timestamps. SQLite retains active incidents and the 100 most recent recoveries. The page shows the latest 30. Acknowledgments and threshold changes are recorded in the admin audit log. Incident transitions also appear in the web service log.

Desktop notifications are optional and require permission on each browser. Leave an admin page open to receive them. Two failed alert polls also trigger a generic connection notification. Background tabs may poll less often. The in-process sampler stops when the web server is down. The independent GitHub Actions workflow **Lord AI public availability** checks the public HTTPS health response on a 15-minute schedule, when its workflow file is updated on main and on manual dispatch. GitHub can delay scheduled jobs. A failed check retries twice before the job fails. When Cloudflare explicitly returns a browser challenge, the workflow reports an edge-only warning and skips application confirmation. The run summary distinguishes this from a validated JSON response. A green edge check alone cannot establish application availability. The monitor does not alter the site’s security policy or attempt to solve challenges. To receive external notifications while the panel is closed, enable Actions failure notifications in GitHub and verify the workflow subscription. This check only verifies HTTPS and application reachability. A passing check does not establish that task execution or ad serving works.
