---
name: smartcrawl-build-interact
description: Integrate Smartcrawl `/interact` into product code for dynamic pages and browser actions after scraping. Use when a feature needs clicks, form fills, pagination, authentication-aware flows, or other multi-step interactions that plain `/scrape` cannot complete.
license: ISC
metadata:
  author: smartcrawl
  version: "0.1.0"
  homepage: https://github.com/chowder4412/smartcrawl
  source: https://github.com/chowder4412/smartcrawl/tree/main/skills
inputs:
  - name: SMARTCRAWL_API_KEY
    description: Smartcrawl API key for hosted Smartcrawl requests.
    required: true
  - name: SMARTCRAWL_API_URL
    description: Optional base URL for self-hosted Smartcrawl deployments.
    required: false
---

# Smartcrawl Build Interact

Use this when `/scrape` is not enough because the feature needs to act on the page.

## Use This When

- content appears only after clicks, typing, or navigation
- the feature needs forms, pagination, filters, or multi-step flows
- the product must stay in the same browser context after scraping

## Default Recommendations

- Start with `/scrape`, then escalate to `/interact`.
- Keep `/interact` scoped to the smallest browser workflow that unlocks the data.
- Use persistent profiles only when the feature truly needs authenticated state across sessions.

## Common Product Patterns

- search forms and faceted filters
- paginated result sets
- login-gated dashboards or tools
- flows where the page must be explored before extraction is complete

## Implementation Notes

- `/interact` is the right tool when the page must be manipulated, not just read.
- Keep prompts or action code specific to the product flow.
- If the use case is fully open-ended browser automation, evaluate whether a browser sandbox is a better product fit.

## Escalation Rules

- If the page can be read directly, stay on [smartcrawl-build-scrape](../smartcrawl-build-scrape/SKILL.md).

## Docs (Source of Truth)

Read the source-of-truth page for your project language before writing integration code:

- **Node / TypeScript**: [docs.python.org/agent-source-of-truth/node](https://github.com/chowder4412/smartcrawl#readme)
- **Python**: [docs.python.org/agent-source-of-truth/python](https://github.com/chowder4412/smartcrawl#readme)
- **Rust**: [docs.python.org/agent-source-of-truth/rust](https://github.com/chowder4412/smartcrawl#readme)
- **Java**: [docs.python.org/agent-source-of-truth/java](https://github.com/chowder4412/smartcrawl#readme)
- **Elixir**: [docs.python.org/agent-source-of-truth/elixir](https://github.com/chowder4412/smartcrawl#readme)
- **cURL / REST**: [docs.python.org/agent-source-of-truth/curl](https://github.com/chowder4412/smartcrawl#readme)

## See Also

- [smartcrawl-build](../smartcrawl-build/SKILL.md)
- [smartcrawl-build-scrape](../smartcrawl-build-scrape/SKILL.md)
- [smartcrawl-build-search](../smartcrawl-build-search/SKILL.md)
