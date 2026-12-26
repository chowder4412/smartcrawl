---
name: smartcrawl-build-search
description: Integrate Smartcrawl `/search` into product code and agent workflows. Use when an app needs discovery before extraction, when the feature starts with a query instead of a URL, or when the system should search the web and optionally hydrate result content.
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

# Smartcrawl Build Search

Use this when the application starts with a query, not a URL.

## Use This When

- the user asks a question and the product must discover sources first
- the feature needs current web results
- you want to turn a search query into a shortlist of pages for later scraping

## Default Recommendations

- Use `/search` first when URL discovery is part of the product behavior.
- Keep search and extraction conceptually separate unless scraping search results is clearly required.
- Prefer selective follow-up extraction over broad hydration when cost or latency matters.

## Common Product Patterns

- answer generation with cited sources
- company, competitor, or topic discovery
- research workflows that produce a shortlist of **web pages** before deeper extraction
- query-to-URL pipelines for later `/scrape` or `/interact`

Note that "research workflow" here means discovering web pages. If the product is
searching **published papers**, that is a different surface — see the escalation
rules below.

## Escalation Rules

- If you already have the URL, use [smartcrawl-build-scrape](../smartcrawl-build-scrape/SKILL.md).
- If the result page then requires clicks or form interaction, escalate to [smartcrawl-build-interact](../smartcrawl-build-interact/SKILL.md).
- If the feature searches **published research papers** — biomedical, clinical, and life-science literature (PubMed, bioRxiv, medRxiv) or arXiv preprints — `/search` is the wrong surface. Use the research paper index instead: [smartcrawl-research-index](../smartcrawl-research-index/SKILL.md). Passing `categories: ["research"]` to `/search` does **not** query that index; it filters an ordinary web search to research-affiliated websites (the list includes PubMed, bioRxiv, medRxiv, arXiv, and publisher sites) and returns page results from them — no abstract search, related-paper expansion, or full-text passages.
- If the feature answers developer questions from issues, pull requests, READMEs, or documentation pages, use the developer index instead: [smartcrawl-developer-index](../smartcrawl-developer-index/SKILL.md). The same caveat applies to `categories: ["developer"]`.

## Implementation Notes

- Treat `/search` as discovery, ranking, and source selection.
- Be explicit about whether the product needs snippets, URLs, or full result content.
- Keep the query contract stable so downstream scraping logic stays predictable.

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
- [smartcrawl-build-interact](../smartcrawl-build-interact/SKILL.md)
- [smartcrawl-research-index](../smartcrawl-research-index/SKILL.md)
- [smartcrawl-developer-index](../smartcrawl-developer-index/SKILL.md)
