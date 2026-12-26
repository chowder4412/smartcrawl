# Smartcrawl Build Skills

Source of truth for the Smartcrawl **build skills** — agent skills for integrating Smartcrawl APIs into product code (SDKs, REST, endpoint selection, API keys).

Edit them here. CI mirrors this directory into the [`chowder4412/skills`](https://github.com/chowder4412/smartcrawl/tree/main/skills) catalog under `skills/build/`, which is where users install from:

```bash
npx skills add chowder4412/skills --skill smartcrawl-build
```

Routing rule for other skill types: CLI skills (including the research/developer index skills) → [`smartcrawl/cli`](https://github.com/chowder4412/smartcrawl/tree/main/apps/local). Workflow skills → [`smartcrawl/smartcrawl-workflows`](https://github.com/chowder4412/smartcrawl). The catalog ([`chowder4412/skills`](https://github.com/chowder4412/smartcrawl/tree/main/skills)) is read-only.

Note: cross-skill links inside SKILL.md files are sibling-relative (`../smartcrawl-x/SKILL.md`) on purpose — installed skills live flat in one directory, so the links resolve at install time even though some targets (e.g. the reference-index skills) are not present in this repo's tree.
