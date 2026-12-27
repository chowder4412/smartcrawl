# Self-hosting Smartcrawl

Start with the [Docker Compose quickstart](README.md#run-the-api) and [scrape a page](README.md#scrape-a-page) before changing the baseline. To run the standalone Rust executable, see [Smartcrawl Local](apps/local/README.md).

## Fresh installation

The default Compose stack publishes only `127.0.0.1:3002`. It runs the Node API and workers, Playwright, RabbitMQ, Redis and NuQ PostgreSQL. The API connects to separate browser and data networks. AI and the admin UI stay off unless configured. The experimental FoundationDB backend needs both `NUQ_BACKEND=fdb` and the `--profile fdb` Compose option.

From the repository root, run `node tools/setup-local.mjs` **once**. It creates a private `_local/deployment` directory. The script stops if that directory already exists. Protect it with filesystem permissions, including Windows ACLs where applicable.

| File | Purpose |
| --- | --- |
| `api-key` | Client bearer credential. Load it in the calling process as `SMARTCRAWL_API_KEY`. |
| `teams.json` | Team IDs, key digests and limits. Only this file is mounted read-only into the API. |
| `compose.env` | Random PostgreSQL, RabbitMQ and Redis passwords and a separate signing secret for upload URLs. |

Use the same env file for all Compose commands. Shell variables can override it. Keep these files outside source control, back them up securely and avoid sharing expanded Compose configuration, environment dumps, signed URLs or logs. Anyone with Docker daemon access can inspect these credentials.

```sh
docker compose --env-file _local/deployment/compose.env config --quiet
docker compose --env-file _local/deployment/compose.env up -d --build --wait
docker compose --env-file _local/deployment/compose.env ps
curl -fsS http://127.0.0.1:3002/health/readiness
```

## Upgrade an existing installation

This changes the authentication, ports, volume layout and broker image. Existing clients using a test key or anonymous access will need a real key. Data under the former shared identity stays separate from newly issued team IDs. Review ownership before migrating old jobs and caches.

1. Stop accepting jobs, drain workers and record the current revision, image versions, credentials and volume names. Back up PostgreSQL, Redis and broker state. Preserve old volumes.
2. Restore into a separate staging project. Use the original credentials for existing stores or change passwords inside those stores as part of the migration. Changing the env file alone cannot update an initialized database. Use a fresh RabbitMQ 4 broker after draining or follow the broker's supported upgrade path. Avoid attaching a RabbitMQ 3 data directory directly to the new image.
3. Verify restored records, an authenticated scrape, cross-team denial and queue processing before switching traffic. Keep the old stack and backups available for rollback. Avoid deleting volumes during a rollback.

## Team access and limits

The standard Node entry point loads `SMARTCRAWL_API_KEYS_FILE` at startup. Its value is a path to a JSON array of team objects. The setup script generates the first team. Each team needs a unique UUID and one to ten distinct SHA-256 hashes of high-entropy keys, encoded as lowercase hexadecimal. Hash the exact bearer token without a prefix such as `Bearer ` or trailing newline. Use random keys with at least 32 random bytes. Send the complete token in the `Authorization: Bearer <token>` header.

| Setting | Default | Behavior |
| --- | ---: | --- |
| `requestsPerMinute` | 120 | All keys for a team share a 60-second Redis window. Excess requests receive 429 and `Retry-After`. If admission is unavailable, valid keys receive 503. |
| `concurrency` | 5 | Team scheduling limit for queued work. |
| `maxPages` | 500 | Limits pages, links, results or URLs per crawl, map, search or batch request. Explicit overages receive 400. Larger defaults are capped. |

For rotation, generate a new client key in your secret manager. Append its digest to the existing team's `keyHashes`, retain the team ID and recreate the API container. Distribute the new secret, verify access and remove the old digest. Recreate the container again and confirm that the retired key receives 401. Reload every replica. For a new customer create a separate team with a fresh UUID.

```sh
docker compose --env-file _local/deployment/compose.env up -d --no-deps --force-recreate --wait api
```

The development bypass requires `SMARTCRAWL_ALLOW_UNAUTHENTICATED=true`, a loopback listener and no registry. Production rejects this bypass, private-target overrides, the unkeyed admin listener and admin keys in URLs. An embedded application supplying custom service modules is responsible for its own access controls.

## Files and service health

The local driver issues ten-minute signed PUT URLs. The URL itself grants permission to upload. Only the issuing team can parse the file. The driver accepts a single write per upload, up to 50 MiB per file, 128 MiB retained per team and 256 MiB retained per API process. Four concurrent parse or file transfer requests can run per process. Files live in memory and disappear on restart. Plan for a shared upload driver before adding API replicas or requiring durable files.

- `GET /health/liveness` checks that the process answers.
- `GET /health/readiness` checks Redis, admission Redis and the selected queue datastore. It returns 503 during draining, on failure or after a 1.8-second probe deadline. Results are cached briefly.
- Monitor RabbitMQ, worker heartbeats, browser health, actual job completion, queue age and disk usage separately. Alert on sustained 429 or 503 responses and elevated request latency.

## Before public traffic

Terminate TLS at a trusted gateway. Set `PARSE_UPLOAD_PUBLIC_BASE_URL` to its externally reachable HTTPS origin. Apply client IP rate limits, body and connection limits, and keep admin and diagnostic endpoints off the public ingress. Set a trusted forwarder count only when the proxy chain is fixed. Avoid logging credentials and query strings.

Constrain worker, browser and proxy egress at the network boundary. Deny private, loopback, link-local, metadata and reserved destinations after DNS resolution and on redirects. Keep `ALLOW_LOCAL_WEBHOOKS` disabled. The browser has a separate network from the databases, but the API and workers still need access to backend services.

Use versioned images and a secret manager for managed deployments. Restrict access to persisted data, set a retention policy and test restoration from backups. Measure expected and peak traffic, test worker loss and recovery, and rehearse rollback. This single-host Compose layout has no automatic failover. Helm, Kubernetes and the standalone Rust server require separate configuration and verification.

## Admin routes

Leave administrative access disabled unless needed. In production the main API accepts only the header-based admin routes below. A configured admin key or upload signing secret must have at least 32 characters. URL-key and internal-listener settings are for isolated development only.

| Variable | Default | Effect |
| --- | --- | --- |
| `BULL_AUTH_KEY` | unset | Turns on the key-protected admin routes. Routes under `/admin/ops/` accept `Authorization: Bearer <BULL_AUTH_KEY>`. |
| `BULL_AUTH_KEY_PREVIOUS` | unset | A second accepted bearer value, so callers can move to a new key without downtime. Clear it once every caller sends the new key. |
| `BULL_AUTH_KEY_PATH_ROUTES` | `false` | Set `true` to keep the old routes that take the key as a path segment, `/admin/<key>/...`, including the queue UI at `/admin/<key>/queues`, for callers not yet on `/admin/ops/` or the internal listener. |
| `ADMIN_INTERNAL_PORT` | unset | Starts a second listener on this port that serves the routes below with no key. Never publish this port. |
| `ADMIN_INTERNAL_HOST` | `localhost` | Address the internal listener binds to. Bind a wider address only behind a network policy that limits who can reach the port. |

Header-authenticated routes: `GET /admin/ops/redis-health`,
`POST /admin/ops/concurrency-queue-backfill`, `GET /admin/ops/metrics`,
`GET /admin/ops/nuq-metrics`, `GET /admin/ops/nuq-fdb-metrics`, and the queue
UI at `/admin/ops/queues`. Each `/admin/<key>/...` route serves the same
handler through the same key check.

Internal listener routes, none of which need a key: the queue UI at
`/admin/queues`; metrics at `GET /admin/metrics`, `GET /admin/nuq-metrics`,
and `GET /admin/nuq-fdb-metrics`; and `GET /admin/redis-health`. Anyone who
can reach the port can use them.

For old development setups, the `smartcrawl_admin_path_route_requests_total` metric counts requests to the
`/admin/<key>/...` routes by `route` and `caller` (never the key), so you can
confirm nothing still uses them before turning them off.

Stuck? Open a
[self-host issue template](https://github.com/chowder4412/smartcrawl/issues/new?template=self_host_issue.md)
or browse [existing issues](https://github.com/chowder4412/smartcrawl/issues).
