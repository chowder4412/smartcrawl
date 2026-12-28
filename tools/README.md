# Local Smartcrawl integration

Keep the supplied archives outside the repository. The source lock records a SHA-256 digest and an expected number of copies for each project. The default archive directory is two levels above the repository root. Pass `--archives "D:\path to archives"` to the build, check and client commands to use another directory.

## Build the local workspace

Use Python 3.11 or later. The importer uses the standard library. It fails if an archive is changed, missing or unrecognized. It never executes archive code. It checks existing files before reuse and preserves symbolic links as inert text. The original files, licenses and generated builds live under the Git-ignored `_local/platform` directory.

```sh
python tools/test_sources.py
python tools/sources.py build
python tools/sources.py check
python tools/sources.py check --strict
```

Open `_local/platform/Smartcrawl.code-workspace` for the monorepo and all 15 source trees. The two identical builder ZIPs share one tree. The original upstream tree stays separate from the edited API.

The check compares every imported source file with its ZIP. Review `inventory.json` and `routes.json` in that folder after each run. The route report compares method and path declarations in the v2 router against the archived OpenAPI document. It normalizes parameter names, separates retired endpoints and lists additional routes. Dynamic registrations, request fields and behavior require separate review. Strict mode exits with an error while documented routes are missing. Never update a digest to hide an unexplained difference.

## Build clients

Use Node 22.13 or later with Corepack. Build the repository SDK first using `pnpm install --frozen-lockfile` and `pnpm run build` inside `apps/js-sdk/smartcrawl`. Then run these commands from the repository root.

```sh
python tools/clients.py --n8n
python tools/smoke_clients.py
python tools/companions.py
```

These steps install locked JavaScript dependencies for the selected clients, compile derived code and run CLI help and MCP tool discovery. The original source trees remain available for comparison. Work in a separate copy if editing generated clients. Rebuilding regenerates them.

| Component | Local integration |
| --- | --- |
| CLI and MCP | Both link to the local Smartcrawl JavaScript SDK. Run `node _local/platform/clients/cli/dist/index.js --help`. The stdio configuration is in `_local/platform/mcp.json`. The default API is `http://localhost:3002`. |
| Claude and Antigravity | Derived plugin files point to that stdio server. Host installation and sign-in are separate. For a local agent builder that uses HTTP, run `python tools/mcp_http.py` to serve `http://127.0.0.1:3102/v2/mcp` while needed. |
| n8n | The optional node build uses the local v2 URL. A container needs a reachable URL for the API in its credential settings. |
| Agent builder, Scouts, Firestarter, web agent, Yoji and skills | `companions.py` creates local working copies under `apps` inside the platform folder. See `companion-changes.json` for adjusted call sites. These retain their own dependency versions. Their databases, AI services, hosted integrations, older API contracts and app setup need independent verification. |
| Crawlee and PDF Inspector | Standalone source trees available for review. The API uses its existing engines and parsers. |
| Documentation and upstream | Sources for reviewing contracts, feature gaps and previous implementations. |

## Self-hosted features

See the [operations guide](operations.md) for monitor, browser, agent, catalog, team and support routes. It includes instructions for [building a private developer index](operations.md#build-a-private-developer-index). The [implementation plan](implementation-plan.md) maps the remaining gaps to archive evidence, prerequisites and acceptance tests.

- Pass `maxAge` in milliseconds for local cache reads. A value of zero forces a new fetch. Use `storeInCache: false` to prevent writing. Eligible public pages up to 2 MiB can be evicted at any time and expire after seven days. Custom headers, browser actions and zero-data-retention requests bypass this cache.
- Request markdown together with `changeTracking` to compare normalized snapshots. Use `modes: ["git-diff", "json"]` and an optional `tag`. Redis 6.2 or later stores the last snapshot per scope for up to 30 days. JSON comparisons use extracted fields when available, otherwise markdown. A prompt or schema for JSON extraction requires AI.
- The updated Playwright service supports PNG and JPEG captures, viewport, selector, clip and full-page options. Actions include wait, click, write, press, scroll, scrape and screenshot. This service does not execute user-supplied JavaScript or generate WebP or PDF captures.
- Local activity includes the most recent 1,000 job records within seven days. Targets are omitted. Feedback is team scoped, requires a matching recent job, expires after seven days and issues no refunds. The default self-hosted deployment shares one local team. Restrict access accordingly.
- Set `LOCAL_USAGE_METERING=true` on the API and workers to count one local unit per successful document and record reported tokens. This is optional operational metering. Monthly totals cover up to 12 months. A remaining balance of `-1` means unlimited. No payments are made. Keep the default off for the unmetered API tests.
- The retired extraction routes return HTTP 410. The Python client can translate a single-URL extraction request to JSON scraping. Multi-URL jobs and agent or web-search options on the legacy extraction endpoint remain unavailable. AI stays disabled until the operator supplies a provider.

## Verification

Run the self-hosted server tests from `apps/api` using the [loopback test configuration](../CONTRIBUTING.md#set-up-api-development) and its normal test services. In a keyed setup the CLI and SDKs need `SMARTCRAWL_API_KEY`. Keep the key in the client environment.

```sh
pnpm harness pnpm exec vitest run src/__tests__/snips/v2/self-hosted-platform.test.ts
```

For the full API suite, replace the test file with `src/__tests__/snips`. Test the SDKs separately with the Playwright service and local metering enabled. The SDK suites include AI requests even if a model is unavailable. Preserve their failures in the report. Neither route counts nor MCP discovery can establish complete feature coverage.

Pass saved JUnit reports to `python tools/results.py api.xml javascript.xml python.xml` to generate `_local/platform/results.md`. The command exits with an error if any case failed. Check the Vitest console for suites with zero runtime and no recorded outcome.

## Verify local clients against a running server

Use the default loopback deployment, developer catalog and API key generated by `tools/setup-local.mjs`. Build the local CLI, MCP and JavaScript SDK first, then install the Python SDK requirements in your environment. Run `python tools/check_local_clients.py`. It checks that an anonymous request is refused and that all four clients can find the reference catalog document using the private key. Failures are reported without printing credentials or response bodies.

For a low-disk machine, the **Self-hosted Compose smoke test** workflow accepts an optional `export_runtime` flag on manual runs. After successful smoke tests it exports only the three built Linux images for one day. Verify the workflow commit and artifact digest before loading the archive. Pull Redis and RabbitMQ separately, then run `docker compose --env-file _local/deployment/compose.env up -d --no-build --wait`.

Pull request tests use GitHub-hosted Linux runners. The default server matrix requires no model provider or proxy. Set repository variables `AI_TESTS` or `PROXY_TESTS` to `true` only with corresponding credentials to enable those additional variants. External scrape evaluations require a configured evaluations app and an explicit evaluation request.
