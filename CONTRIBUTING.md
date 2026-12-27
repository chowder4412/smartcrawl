# Contributing to Smartcrawl

Thanks for helping make Smartcrawl better. Keep each change focused, prove the behavior you changed, and make the pull request easy to review.

## Choose the right workflow

| If you want to | Start here |
| --- | --- |
| Change the API, workers, or tests | [Run Smartcrawl locally for development](https://github.com/chowder4412/smartcrawl#readme) |
| Run Smartcrawl on your own infrastructure without changing product code | [Self-hosting Smartcrawl](https://github.com/chowder4412/smartcrawl#readme) |
| Change an SDK | The matching directory under [`apps/`](./apps/) and its package scripts |
| Improve the public documentation | The [`smartcrawl-docs`](https://github.com/chowder4412/smartcrawl) repository |

Local development and self-hosting are different paths. Development uses the API harness and `apps/api/.env`; the Docker Compose deployment uses the root configuration. Do not copy one environment file into the other.

## Set up API development

Use Node.js 22, pnpm 11.4.0, a local Redis, and Docker or Podman for the harness-managed PostgreSQL and RabbitMQ containers. For a keyed development server, generate the registry once with `node tools/setup-local.mjs` from the repository root. Configure `apps/api/.env` using `apps/api/.env.example`. Keep the listener on `127.0.0.1`.

For isolated, unkeyed snips, omit `SMARTCRAWL_API_KEYS_FILE` from that environment, set `SMARTCRAWL_ALLOW_UNAUTHENTICATED=true` and `HOST=127.0.0.1`, then run `pnpm install` in `apps/api` and use the harness below. The keyed CI suite creates its own disposable identities and exercises both authorization and outage recovery. Never point these tests at a live service.

## Make a focused change

1. Fork the repository and create a branch whose name describes the change.
2. Reproduce the current behavior before editing.
3. Add or update coverage for the successful path and relevant failures.
4. Make the smallest change that satisfies those tests.
5. Run the narrowest useful checks before opening a pull request.

For API changes, prefer end-to-end snippet coverage when the behavior crosses routes, workers, queues, or scraping engines.

## Run API tests with the harness

From `apps/api`, run the snippet suites with their dependencies:

```bash
pnpm harness pnpm test:snips
```

For a narrower test, pass the relevant Vitest path through the same harness:

```bash
pnpm harness pnpm exec vitest run path/to/test.ts
```

The harness starts the API, workers, PostgreSQL, and RabbitMQ for the command, then cleans up the processes and containers it started.

## Run the core unit tests

Unit tests that need no credentials and no running services form the core suite. From `apps/api`:

```bash
pnpm test:core
```

The suite runs every `src/**/*.test.ts` file that [`vitest.core.config.ts`](./apps/api/vitest.core.config.ts) does not exclude, so a new unit test joins it without being registered. CI runs it on every pull request.

Do not bypass failing checks. Fix failures caused by your change and call out unrelated repository failures with enough detail for a reviewer to reproduce them.

## Open the pull request

Include:

- why the change is needed;
- what behavior changed;
- the exact tests or checks you ran;
- any configuration, migration, security, or deployment impact; and
- screenshots or request/response evidence when they make the result easier to verify.

Keep credentials, local environment files, raw user data, and generated secrets out of commits and pull requests.

## Get help

Use [GitHub issues](https://github.com/chowder4412/smartcrawl/issues) for reproducible bugs and feature discussions. For community help, join the [Smartcrawl Discord](https://github.com/chowder4412/smartcrawl).
