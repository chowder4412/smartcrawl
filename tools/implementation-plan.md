# Smartcrawl implementation plan

## What the ZIP review established

The pinned set contains 16 archives and 15 distinct projects. One builder archive is a duplicate. The local source check validated 14,443 files and found handlers for all 60 active v2 operations. Both legacy extraction operations still return HTTP 410. This check measures route coverage only.

## Implementation status

The following results cover the self-hosted deployment. See the [operations guide](operations.md) for configuration and limitations.

| Workstream | Implemented and exercised | Remaining evidence or work |
| --- | --- | --- |
| URL policy | Redirect checks, policy isolation, browser proxy, nested sitemap and expiring score file tests | An approved reputation feed and network controls for other deployment-specific transports |
| Catalog | Staged and activated 219 private documents, checked references and rejection of invalid input, tested rollback | Authorized government, paper and protein exports, update schedules and large-scale indexing |
| Models | Bounded schema handling, a shared daily agent and monitor budget, cancellation and monitor judgments with local model doubles | Real provider behaviour, quality and cost, multi-turn storage and thread deletion |
| Web Bot Auth | Local signing and verification fixtures, refusal of stale, altered or unsupported requests | Public directory hosting, successful signed transport against a separate operator-controlled receiver |
| Browser | Retained form field, cross-team isolation, teardown, JPEG frame and fresh-page checks | Continuous video, separate programmable sandbox, multi-instance routing and restart tests |
| Delivery | Local webhook recovered from HTTP 503 with a stable event ID, authenticated loopback and Redis restart checks | Durable delivery queue, email, Slack, backup restoration, load and image rollback drills |

The [authenticated and regression jobs](https://github.com/chowder4412/smartcrawl/actions/runs/52234119132) and [Compose smoke test](https://github.com/chowder4412/smartcrawl/actions/runs/52234119072) exercised API revision `ac0a788`. The keyed run passed 124 tests and skipped four. It also passed 109 service contracts, eight browser helper tests and seven importer tests. Provider-dependent behavior is unverified.

## Original gap assessment

The private developer catalog and URL filters are the first deliverables from this review. See the [operations guide](operations.md) for setup. The local catalog contains 219 documentation records. Some articles describe hosted features, so a search hit alone does not establish availability on this deployment.

| Area | Evidence in the local source trees | Gap to close |
| --- | --- | --- |
| Search | `docs/features`, `docs/sdks`, `docs/api-reference`, `mcp/src/developer.ts`, `mcp/src/research.ts` | The documents can populate developer search. The MCP code calls a backend. No complete government, paper or protein collections were identified. PDF examples are test fixtures. |
| URL policy | `docs/features/threat-protection.mdx`, `upstream/apps/api/src/lib/request-context.ts`, `upstream/apps/api/src/scraper/scrapeURL/index.ts` | Team rules now cover entry URLs, discovered crawl links, queued sitemap jobs and map results. A regularly updated reputation source and coverage of every network hop are still missing. |
| AI | `upstream/apps/api/src/lib/generic-ai.ts`, `web-agent/agent-core/src/agent.ts` | Provider adapters are present. The archives contained no identified model weights or provisioned model endpoint. Collection without AI remains available. |
| Browser | `cli/src/commands/browser.ts`, `upstream/apps/playwright-service-ts/api.ts` | The CLI expects optional remote debugging and live views. The current service offers bounded actions and encrypted profiles. Reopening a scrape reloads the URL. |
| Web Bot Auth | `docs/api-reference/endpoint/web-bot-auth-verify.mdx` and the v2 OpenAPI contract | Settings, key storage and directory verification exist. No complete outbound signer or deployed public directory was identified. |
| Monitoring and support | `scouts/supabase/functions/scout-cron/index.ts`, `cli/src/commands/doctor.ts` | Scheduling and rule-based diagnostics work locally. AI judging, provider delivery and hosted support workflows require separate integrations. |

Paths in this table are relative to the private `_local/platform` workspace. Never commit that workspace or any generated catalog.

## Delivery order

### 1. Enforce URL decisions before every connection

**Owner** — API and Playwright maintainers. Can start with local fixtures.

- Use [the shared policy evaluator](../apps/api/src/lib/target-policy.ts) for each redirect destination, nested sitemap retrieval, browser navigation, click destination and HTTP subresource. Apply the private-address guard independently of team allowlists. Keep both checks in the actual network path.
- In the fetch engine, handle redirects one hop at a time. Limit redirects, remove origin-bound credentials on origin changes, and cancel the previous response. Apply the same checks to service-side fetches for robots and files.
- Carry a validated, bounded policy snapshot into browser contexts. Route all browser traffic through the controlled network boundary. Use a two-host fixture with a request counter so the test detects a blocked connection even if the result is later discarded.
- Add a reputation adapter with an operator-selected feed or service, expiry information, timeouts and explicit unavailable responses. Keep local file scores usable offline. The operator must approve any provider receiving target URLs.

**Acceptance** — An allowed redirect succeeds. A blocked redirect, nested sitemap or browser request reaches the denied test server zero times. A blocked sibling does not interrupt allowed crawl pages. Test open and closed failure modes, stale scores, team isolation and request overrides. Keep external reputation disabled until the provider is selected.

### 2. Populate the missing search collections

**Owner** — Data engineering. The operator supplies authorized exports, source identifiers, update cadence and distribution terms.

- Add a staging importer per collection using [the catalog schema](../apps/api/src/lib/search-catalog.ts). Start with government notices, then papers, citation relationships and public protein identity metadata. Keep fixture records separate from operator data.
- Store a manifest with release ID, source URL, import time, row count, content digest and rejected rows. Validate identifiers, duplicates, dates, source URLs and cross-references before publishing. Reject an incomplete release and retain the previous one.
- For small deployments, combine validated records with the developer catalog using `tools/catalog.py --base`. Move larger deployments beyond the 16 MiB file or 10,000-row collection limit to a versioned database with full-text indexes and stable pagination. Keep the response contracts in [indexes.ts](../apps/api/src/controllers/v2/platform/indexes.ts).
- Evaluate optional semantic ranking against a fixed relevance set only after lexical search is working. Keep a lexical fallback during model outages.

**Acceptance** — Compare counts to the supplier manifest. Verify known queries, missing records, date and jurisdiction filters, references, ambiguous identity matches and rollback after a corrupt update. Restrict every shared catalog to data authorized for all teams.

### 3. Enable optional inference and richer agent jobs

**Owner** — API maintainers and the operator responsible for the chosen model.

- Keep `mode: "collect"` available independently. Until a provider is supplied, leave the model variables unset and retain the explicit unavailable response for model requests.
- Use the existing Ollama or OpenAI-compatible adapter. Resolve reachability from the API container, confirm the model name, and run a synthetic extraction before sending real data. Keep credentials in the private deployment environment.
- Extend [agent jobs](../apps/api/src/controllers/v2/platform/agents.ts) with bounded structured output, per-team budgets, cancellation during inference and trace events. Add thread continuity only after testing ownership, expiry and deletion. Reuse the provider for opt-in monitor judging and summaries.
- Test provider responses with a deterministic local stub first. Gate live model tests on provider configuration. Evaluate missing, malformed, delayed and oversized results separately from model quality.

**Acceptance** — The no-provider suite still passes. A configured model produces schema-valid output on a known page, cancellation prevents late writes, another team cannot read results, and a provider outage leaves plain collection functional. Record live provider results separately.

### 4. Sign outbound requests with an operator-owned identity

**Owner** — Platform and API maintainers. Public verification needs an operator-controlled HTTPS origin and a publishing process.

- Serve only public keys in the well-known directory. Exercise the [existing verifier](../apps/api/src/controllers/v2/platform/directory.ts) against a controlled signed response, a stale response and a rotated key. Keep the application private key outside the public web root.
- Add an explicit opt-in signing path at the final outbound HTTP boundary. Use an established HTTP Message Signatures implementation and the configured team identity. Derive covered fields from the actual request. Reevaluate redirects before signing and never forward an old signature to a new authority.
- Redact sensitive headers and target query strings from API, worker and Playwright logs. Give unsupported transports a clear refusal when signing is required. Keep signing disabled until verification succeeds.

**Acceptance** — An independent receiver verifies the signed request. Wrong-host, expired and modified requests fail. Rotating and deleting a key changes subsequent behavior. No private material appears in logs or job payloads. Use fixtures until a public origin is available.

### 5. Preserve browser state and extend interaction safely

**Owner** — Browser service maintainers. Requires an isolated runtime for programmable sessions.

- Add opt-in retention of a Playwright page after a browser-backed scrape. Return a short-lived team-bound reference to the owning worker. Close on expiry, cancellation or team deletion. Skip handoff for zero-retention requests. Keep URL reload as an explicitly labeled fallback.
- Add authenticated, expiring, read-only live views with connection limits. Keep the current action grammar as the default and teach generated clients to display available capabilities.
- Evaluate programmable sessions only in a separate disposable environment with per-job isolation, network policy, resource limits, no host credentials and guaranteed teardown. Keep direct host execution and public debugging ports disabled.

**Acceptance** — A form value persists across interaction on the retained page. New sessions have no access to it. Other teams and expired references are refused. Test disconnect, worker restart, profile deletion and resource cleanup.

### 6. Verify delivery, compatibility and release readiness

**Owner** — Integrations and release engineering.

- Exercise monitor webhooks with a local receiver, retries, duplicate events and failure recovery. Add verified email opt-in and Slack delivery only after the corresponding accounts are configured. Keep diagnostics local by default.
- Run the CLI, MCP, JavaScript and Python clients against the same authenticated test stack. Check the monitor interval discrepancy between the five-minute OpenAPI contract and a hosted-only 15-minute test. Keep retired extraction routes explicit and document migration to scrape or agent jobs.
- Run `python tools/sources.py check --strict` after route changes. Run focused snips through `pnpm harness pnpm exec vitest run` in `apps/api`. Require a separate report for live providers, datasets, browser state, signature interoperability and delivery.
- Resolve unavailable CI runners and inspect the separate Scrape Evals startup failure. Exercise backup restoration, queue recovery, load limits and a rollback to the last known working image and catalog before public rollout.

**Acceptance** — Record each capability as passed, failed, skipped or awaiting an external input. Confirm that the selected deployment has a tested rollback and that every feature advertised as available passed its own behavior tests. Keep any unverified integrations disabled.
