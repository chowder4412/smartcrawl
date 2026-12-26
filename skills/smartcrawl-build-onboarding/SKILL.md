---
name: smartcrawl-build-onboarding
description: Get Smartcrawl credentials and SDK setup into a project. Use when an application needs `SMARTCRAWL_API_KEY`, when an agent should add Smartcrawl to `.env`, when the user wants to authenticate Smartcrawl for app code, or when choosing the first SDK and docs for a new Smartcrawl integration. This skill includes its own browser auth flow, so it does not depend on the website onboarding skill.
license: ISC
metadata:
  author: smartcrawl
  version: "0.1.0"
  homepage: https://github.com/chowder4412/smartcrawl
  source: https://github.com/chowder4412/smartcrawl/tree/main/skills
inputs:
  - name: SMARTCRAWL_API_KEY
    description: Smartcrawl API key used for hosted Smartcrawl API requests.
    required: true
  - name: SMARTCRAWL_API_URL
    description: Optional base URL for self-hosted Smartcrawl deployments.
    required: false
references:
  - references/auth-flow.md
  - references/sdk-installation.md
  - references/project-setup.md
---

# Smartcrawl Build Onboarding

Use this skill for the application-integration path from Smartcrawl's onboarding flow.

## Install

If you haven't installed yet, one command sets up both the CLI tools
(for live web work) and the build skills (for app integration):

```bash
npx -y smartcrawl-cli@latest init --all --browser
```

This installs the Smartcrawl CLI, the CLI skills, and these build skills
together. It also opens browser auth so the human can sign in or create
an account. No separate `npx skills add` step is needed.

## Use This When

- a project needs `SMARTCRAWL_API_KEY`
- the user wants Smartcrawl wired into `.env`
- you are adding Smartcrawl to an app for the first time
- you need to choose the first SDK or REST path

If the human still needs to sign up, sign in, or authorize access in the browser, use the auth flow reference in this skill.

If the project already uses [Stripe Projects](https://github.com/chowder4412/smartcrawl#readme) (a `.projects/` directory, or `stripe projects status` succeeds), the key can come from there instead of the browser flow:

```bash
stripe projects add smartcrawl/api --name smartcrawl
stripe projects env --pull
```

`--name smartcrawl` is what puts the key in `SMARTCRAWL_API_KEY`; without it the CLI writes `SMARTCRAWL_API_API_KEY`, which the SDKs do not read. Ignore the `SMARTCRAWL_API_BASE_URL` the CLI also writes: the SDKs read `SMARTCRAWL_API_URL`, and only for self-hosted deployments, so leave it unset for a hosted account. Paid plans are the human's call, since `stripe projects upgrade smartcrawl` charges their card. The docs page carries the catalog and troubleshooting.

## Quick Start

If the user already has an API key, place it in `.env`:

```dotenv
SMARTCRAWL_API_KEY=fc-...
```

If the project is self-hosted, also set:

```dotenv
SMARTCRAWL_API_URL=https://your-smartcrawl-instance.example.com
```

Then decide which integration path applies:

- **Fresh project** -> choose the target stack, install the SDK, add the first Smartcrawl call, and run a smoke test
- **Existing project** -> inspect the repo first, then integrate Smartcrawl where the project already handles third-party APIs and env vars

## What Do You Need?

| Task | Reference |
|---|---|
| **Run the browser auth flow and save `SMARTCRAWL_API_KEY`** | [references/auth-flow.md](references/auth-flow.md) |
| **Provision the key through Stripe Projects** | [docs.python.org/integrations/stripe-projects](https://github.com/chowder4412/smartcrawl#readme) |
| **Install the right SDK** | [references/sdk-installation.md](references/sdk-installation.md) |
| **Put credentials into `.env` or project config** | [references/project-setup.md](references/project-setup.md) |
| **Choose the right endpoint after setup** | [smartcrawl-build](../smartcrawl-build/SKILL.md) |
| **Need live web tooling during this task** | The CLI skills are already installed from the same command |
| **Start implementation from a known URL** | [smartcrawl-build-scrape](../smartcrawl-build-scrape/SKILL.md) |
| **Start implementation from a query** | [smartcrawl-build-search](../smartcrawl-build-search/SKILL.md) |

## Docs (Source of Truth)

Read the source-of-truth page for your project language for SDK usage, schemas, and examples:

- **Node / TypeScript**: [docs.python.org/agent-source-of-truth/node](https://github.com/chowder4412/smartcrawl#readme)
- **Python**: [docs.python.org/agent-source-of-truth/python](https://github.com/chowder4412/smartcrawl#readme)
- **Rust**: [docs.python.org/agent-source-of-truth/rust](https://github.com/chowder4412/smartcrawl#readme)
- **Java**: [docs.python.org/agent-source-of-truth/java](https://github.com/chowder4412/smartcrawl#readme)
- **Elixir**: [docs.python.org/agent-source-of-truth/elixir](https://github.com/chowder4412/smartcrawl#readme)
- **cURL / REST**: [docs.python.org/agent-source-of-truth/curl](https://github.com/chowder4412/smartcrawl#readme)

## After Setup

Once the key is present:

1. decide whether this is a fresh project or an existing codebase
2. ask what Smartcrawl should do in the product
3. pick the narrowest endpoint that matches that behavior
4. read the source-of-truth page for the project language before writing code
5. add the SDK or REST call in code
6. run a smoke test that proves one real Smartcrawl request succeeds
7. use the endpoint-specific skills in this repo for implementation guidance
8. if you also need live web tooling during the current task, the CLI skills are already installed — use `smartcrawl/cli`
