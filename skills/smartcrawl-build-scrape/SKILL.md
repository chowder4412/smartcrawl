---
name: smartcrawl-build-scrape
description: Integrate Smartcrawl `/scrape` into product code for single-page extraction. Use when an app already has a URL and needs markdown, HTML, links, screenshots, metadata, or structured page output. Prefer this skill over broader crawl patterns when the feature is page-level.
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
references:
  - references/freshness-and-liveness.md
---

# Smartcrawl Build Scrape

Use this when the application already has the URL and needs content from one page.

## Use This When

- the feature starts from a known URL
- you need page content for retrieval, summarization, enrichment, or monitoring
- you want the default extraction primitive before considering `/interact`

## Default Recommendations

- Return `markdown` unless the feature truly needs another format.
- Use `onlyMainContent` for article-like pages where nav and chrome add noise.
- Add waits or other rendering options only when the page needs them.

## Freshness and Liveness

- Smartcrawl reuses recently indexed content, which is what makes repeat reads of the same URL fast. Set `maxAge` (milliseconds) to bound how old a reused copy may be, or `maxAge: 0` to skip index reuse for a freshness-critical read.
- Read `metadata.cacheState` and `metadata.cachedAt` to see what you actually got.
- A successful scrape reports what the page returned. Whether the thing the page describes is still active is a source-specific judgment your code makes.
- See [references/freshness-and-liveness.md](references/freshness-and-liveness.md) for the tradeoff, the metadata, and the decision rule.

## Common Product Patterns

- knowledge ingestion from known URLs
- enrichment from a company, product, or docs page
- pricing, changelog, and documentation extraction
- page-level quality checks or monitoring

## Escalation Rules

- If you do not have the URL yet, start with [smartcrawl-build-search](../smartcrawl-build-search/SKILL.md).
- If content requires clicks, typing, or multi-step navigation, escalate to [smartcrawl-build-interact](../smartcrawl-build-interact/SKILL.md).

## Implementation Notes

- Keep the integration narrow: one feature, one URL, one extraction contract.
- Treat `/scrape` as the default primitive for downstream LLM or indexing pipelines.
- Request richer formats only when the consumer needs them, such as links, screenshots, or branding data.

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
- [smartcrawl-build-search](../smartcrawl-build-search/SKILL.md)
- [smartcrawl-build-interact](../smartcrawl-build-interact/SKILL.md)
