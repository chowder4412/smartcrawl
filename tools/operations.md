# Self-hosted Smartcrawl operations

Use the team key and local API from the [setup guide](../README.md#run-the-api). Paths below start at `/v2`. Every operation requires the same bearer credential as a scrape. Keep the Playwright service, Redis, and team registry private.

The archive check counts method and path matches. It cannot check responses, paid services, provider availability, or client behavior. The two legacy extraction endpoints still return 410. The following 36 operations are self-hosted implementations with specific limits.

| Group | API paths and methods | What runs locally |
| --- | --- | --- |
| Monitors (8) | GET and POST `/monitor`, GET, PATCH and DELETE `/monitor/:id`, POST `/monitor/:id/run`, GET `/monitor/:id/checks` and `/monitor/:id/checks/:checkId` | Cron schedules, manual checks, change history and webhooks |
| Browser (7) | GET and POST `/interact`, POST `/interact/:id/execute`, DELETE `/interact/:id`, GET `/browser/profiles`, POST and DELETE `/scrape/:id/interact` | Team-owned Playwright sessions, constrained actions and saved profiles |
| Research agent (6) | GET and POST `/agent`, GET and DELETE `/agent/:id`, GET `/agent/:id/trace` and `/agent/:id/snapshots/:snapshotId` | Asynchronous page collection and optional model calls |
| Catalogs (8) | GET and POST `/search/developer` and `/search/gov`, GET `/search/research/papers`, `/search/research/papers/:id`, `/search/research/papers/:id/similar` and `/search/research/proteins` | Keyword search and lookup in operator-supplied records |
| Team (6) | GET and PUT `/team/threat-protection`, GET, PUT and DELETE `/team/web-bot-auth`, POST `/team/web-bot-auth/verify` | Entry URL policy, encrypted key management and directory checks |
| Support (1) | POST `/support/ask` | Rule-based troubleshooting with scoped job lookup |

## Configure an existing deployment

Fresh installations get two independent random values from `node tools/setup-local.mjs`. For an existing deployment, preserve the current credentials. Add any missing values to the private `_local/deployment/compose.env`. Generate a separate 32-byte value for each with `node -p "require('crypto').randomBytes(32).toString('hex')"` in a private terminal. Keep these values out of logs, clients and Git.

- `SMARTCRAWL_BROWSER_TOKEN` authenticates internal API calls to Playwright and protects saved profiles. Both services must have the same value. Rotating it makes previous profiles unreadable.
- `SMARTCRAWL_STORAGE_KEY` is 64 hexadecimal characters. It encrypts Web Bot Auth private keys and short-lived scrape URLs. Back it up with the deployment credentials before rotating or migrating.
- `SMARTCRAWL_INDEX_FILE` and `SMARTCRAWL_RISK_FILE` are optional absolute paths in the API container. Compose mounts `_local/deployment/catalog` read-only at `/run/catalog`. This directory is shared across teams. Only include material that every team may read. Restart the API after changing files.

Run `docker compose --env-file _local/deployment/compose.env up --build -d --wait` from the project root. Use a single Playwright instance for session affinity. Existing sessions end on restart. Saved profiles use the `browser-profiles` volume. The worker uses the API's Redis and BullMQ services. Agent jobs and monitors use the owning team's request limits for their internal API calls.

## Monitor a page

Send this JSON to `POST /monitor` using a URL you have permission to monitor.

```json
{
  "name": "Project documentation",
  "schedule": {"cron": "0 * * * *", "timezone": "UTC"},
  "targets": [{"type": "scrape", "urls": ["https://github.com/chowder4412/smartcrawl"]}],
  "retentionDays": 30
}
```

Use `data.id` to run a manual check, then follow the returned check ID. The first check records new pages. Subsequent checks compare text hashes and include a bounded excerpt for changes. A failed fetch does not count as a removal. A paused schedule still accepts manual checks. Delete the monitor to remove its stored history.

Use a five-field cron expression or a supported interval such as `every 30 minutes`. Checks must be at least five minutes apart. A team can have 50 monitors. Each check can request up to 10 pages across scrape, crawl and search targets. Each monitor retains at most 100 checks. A search target requires a configured search backend. Use `monitor.page` and `monitor.check.completed` for webhooks. A failed monitor POST can be attempted up to three times for network errors, HTTP 408, 429 or 5xx. Receivers should deduplicate by `webhookId` and accept the direct URL without redirecting. Retries run in memory. A worker restart can interrupt delivery. Slack and email delivery are unavailable.

Supply a `goal` to request AI judging of new, changed or removed pages. Use `judgeEnabled: false` to store a goal without running inference. Judging uses bounded before and after excerpts. Without a provider, enabling it returns HTTP 503. A failed judgment leaves `isMeaningful` null and adds `judgmentError` to the observation. Review partial checks before acting on changes.

## Use a browser session

`POST /browser` is an alias for `POST /interact`. Start with `{"ttl":300}`. Use the returned ID in `POST /browser/:id/execute`.

```json
{
  "actions": [
    {"type": "goto", "url": "https://github.com/chowder4412/smartcrawl"},
    {"type": "title"},
    {"type": "text", "selector": "main"}
  ]
}
```

The action list also supports `click`, `fill`, `value`, `press`, `wait`, `snapshot`, `url` and `screenshot`. A few CLI and SDK commands such as `agent-browser snapshot` are parsed into actions. Arbitrary scripts, shell execution, AI prompts, region routing, CDP access and live streaming are unavailable. A session supports up to 12 actions per call, a 60-second command timeout and a maximum one-hour lifetime. Each team has up to three simultaneous sessions.

Set `profile` to `{"name":"docs","saveChanges":true}` at creation to retain cookies and local storage on close. End the session with `DELETE /browser/:id`. List saved profiles with `GET /browser/profiles` or `GET /interact/profiles`. Remove a saved profile with `DELETE /interact/profiles/:name`. A profile holds up to 1 MiB and each team has a limit of 20. Treat saved cookies as credentials.

After a successful synchronous scrape, `POST /scrape/:id/interact` can reopen its original URL for 15 minutes. The first interaction starts a fresh page. Changes to the original page's memory and authenticated request headers are not replayed. Further calls share the new page until it closes. Zero-retention scrapes skip this handoff. The interaction response labels this mode `handoff: "reloaded"`.

To keep a page in memory, use `retainBrowserSession: true` on a synchronous `POST /scrape` with the keyed Playwright deployment. The page must permit retention. Cookies set by the response, private or no-store responses, custom request headers and zero-retention mode prevent this handoff. Use `data.metadata.scrapeId` with `POST /scrape/:id/interact` within five minutes. A retained page returns `handoff: "retained"`. A closed or expired page cannot be recreated using the reference. End it with `DELETE /scrape/:id/interact`. Sessions belong to a single browser service instance. Restarts lose them.

For a standalone session, an authenticated `GET /browser/:id/view` returns one JPEG with private, no-store caching. It shares the single active command limit. No public viewing URL is issued.

## Run research with or without a provider

`POST /agent` accepts an explicit collection mode without AI.

```json
{
  "prompt": "Collect the README",
  "mode": "collect",
  "urls": ["https://github.com/chowder4412/smartcrawl"],
  "maxCredits": 1
}
```

Poll `GET /agent/:id` for `completed` or `failed`. The trace lists the final snapshot ID. DELETE cancels pending work and prevents later results from replacing cancellation. A request already in flight can finish. The API retains up to 100 runs per team in 24 hours. Prompts, source URLs and results are stored in Redis during that period. Collection keeps up to 12,000 characters per page and reports truncation. Local units count attempted page scrapes. The limit is five pages per run.

The default `extract` mode and `chat` require a configured provider and return `503 LLM_NOT_CONFIGURED` without one. Existing OpenAI-compatible or Ollama settings apply. Model requests include the prompt and excerpts. A flat object schema can specify string, number, integer and boolean properties. Without URLs the model modes try local search first. The shared `SMARTCRAWL_MODEL_CALLS_PER_DAY` limit applies per team per UTC day to agent inference and monitor judging. It defaults to 100 attempts and zero disables these calls. Failed requests still consume an attempt. Cancel a running agent with `DELETE /agent/:id`. Cancellation stops local processing and requests provider cancellation. The provider can still charge for work already performed. These jobs do not implement multi-turn threads, hosted model selection, tool exchanges, arbitrary browser control or a hosted billing ledger.

## Build a private developer index

After provisioning the local deployment, run the following commands from the repository root with the pinned ZIPs available.

```sh
python tools/sources.py check --strict
python tools/catalog.py
```

The importer reads selected Markdown and MDX files as text. It checks the archive hashes, generates stable document IDs and writes `_local/deployment/catalog/smartcrawl-docs.json`. It does not execute the examples. The generated file is private to the deployment and shared with its authenticated teams. Keep it out of Git.

Set `SMARTCRAWL_INDEX_FILE=/run/catalog/smartcrawl-docs.json` in the private Compose environment and recreate the API container. For the default loopback deployment, send an authenticated GET to `/v2/search/developer?query=monitor&sources=smartcrawl-docs`. Each passage points to `GET /v2/search/developer/documents/:id` on localhost. Request that path with your team key to read the source as JSON. The path accepts only an indexed document ID. Some articles describe capabilities that require hosted services.

Use `python tools/catalog.py --refresh` to regenerate the documentation after reviewing archive updates. Use `--base path/to/catalog.json` to include existing operator records. The importer reserves the source name `smartcrawl-docs` and replaces those rows on refresh. Keep the original base file as a backup. Restart the API after replacing a loaded catalog.

### Stage and roll back a catalog

Prepare a complete catalog and an independent JSON release description in the private deployment directory. For the initial developer catalog a description can be `{"id":"docs-v1","source":"https://github.com/chowder4412/smartcrawl","counts":{"developer":219}}`. Use actual source counts and a new ID for every update. Include each supplied collection in the counts. The importer rejects the whole release on validation failure.

Run these commands from `apps/api` after installing dependencies.

```sh
node --import tsx scripts/local-catalog.ts stage ../../_local/deployment/release.json ../../_local/deployment/catalog/smartcrawl-docs.json
node --import tsx scripts/local-catalog.ts activate docs-v1
```

Point `SMARTCRAWL_INDEX_FILE` at `/run/catalog/active.json` and recreate the API container after changing the setting. Activation verifies the digest and replaces the active file atomically. To roll back, activate a previous release ID. Keep manifests and all input data private. The file store remains limited to 16 MiB and 10,000 rows per collection.

## Supply search data and risk ratings

Use [the synthetic catalog](../apps/api/src/__tests__/snips/v2/fixtures/catalog.json) for the JSON shape. Supply your own records in `_local/deployment/catalog/index.json` and set `SMARTCRAWL_INDEX_FILE=/run/catalog/index.json` in the private environment. Omit collections you do not serve. A missing collection returns `503 INDEX_NOT_CONFIGURED`, an invalid file returns `503 INDEX_INVALID`, and an unsuccessful query of an installed collection returns an empty result or `not_found`.

The file limit is 16 MiB with up to 10,000 records per collection. The API ranks keywords locally. It can filter developer records by repository, source, type, license or language, government records by court and jurisdiction, and papers by authors, categories and dates. Similar papers use term overlap or supplied citation links. Protein lookup returns supplied identity metadata only. No external indexes, full annotation feeds, semantic embeddings or neural rerankers are bundled.

For URL checks, set `SMARTCRAWL_RISK_FILE=/run/catalog/risks.json` to load a local map of lowercase hostnames to integer scores from 0 to 100. For example, `{"blocked.example.invalid":95}`. An unlisted host in a loaded map gets zero. With no valid file, `failurePolicy: "closed"` blocks unrated requests, while `"open"` allows them subject to explicit rules. The default team mode is `off`. The default threshold is 70.

In `normal` mode, whitelisted hosts take precedence over the team's blacklist and blocked top-level domains. Exact names and `*.example.org` subdomain patterns are supported. Explicit request overrides require `allowRequestOverrides`. The policy checks submitted v2 scrape, batch, crawl and map entry URLs and explicit session navigation. Discovered crawl links and queued sitemap jobs use the crawl's policy snapshot and local scores. Map results use domain rules only. Direct GET and HEAD fetches recheck redirect destinations. Playwright applies host rules to navigation and HTTP subresources through its scoped proxy. A policy change invalidates an existing session on its next command. Use a dated feed such as `{"scores":{"blocked.example.invalid":95},"expiresAt":"2030-01-01T00:00:00Z"}` to expire stale scores. Updates are read within 30 seconds. Keep the existing private-address protections and network isolation enabled. A local score file supplies no external threat intelligence.

## Web Bot Auth and support

The team key API accepts an Ed25519 PKCS#8 PEM, HTTPS origin, printable user agent and matching robots token. Only public key metadata is returned. Directory verification reads the configured origin's `/.well-known/http-message-signatures-directory` through a pinned HTTPS connection with no redirects. It checks the public key, SHA-256 content digest and an Ed25519 signature covering `"@authority";req` and `"content-digest"` with creation time, expiry and key ID. This is a limited [HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421.html) and [Digest Fields](https://www.rfc-editor.org/rfc/rfc9530.html) profile. Check `data.ok` even on HTTP 200. The operator must host the signed directory on their own public HTTPS origin. Never publish the private key.

With the directory verified and team identity enabled, add `webBotAuth: true` to a synchronous HTTPS `POST /scrape`. Only direct GET text formats (markdown, html, rawHtml and links) are supported. The worker signs the authority and Signature-Agent on each allowed hop using [http-message-signatures](https://github.com/dhensby/node-http-message-signatures) and the [Web Bot Auth profile](https://developers.cloudflare.com/bots/reference/bot-verification/web-bot-auth/). A new signature is produced for each redirect. Key rotation, deletion or an expired verification stops signing. This mode excludes browser actions, request headers, proxy routing, caching and browser handoff. Public interoperability requires a separate live verification.

Send `{"question":"Why are my scrape results stale?"}` to `POST /support/ask`. Include a `jobId` to check the current team's recent activity or agent run, as the CLI doctor command does. Diagnostics report available evidence and can suggest request parameters. They do not change settings, retry work or send your question to a model.
