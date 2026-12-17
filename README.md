# aeo-citation-bench

![CI](https://img.shields.io/github/actions/workflow/status/lucascorrei4/aeo-citation-bench/ci.yml?branch=main&label=CI)
![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6.svg)
![Node](https://img.shields.io/badge/Node-%3E%3D20-339933.svg)

**Cross-engine Answer Engine Optimization (AEO) and AI citation benchmarking CLI** for **ChatGPT Search**, **Perplexity**, **Gemini**, **Claude Search**, **Grok**, and **Google SERP**.

Most AI visibility trackers treat a simple brand mention or a raw grounding URL as a win. In reality, growth teams need to separate **four distinct signals**:

1. **Brand Mentioned**: Your brand appears anywhere in the generated answer.
2. **Direct URL Cited**: Your canonical domain (or blog subdomain) is attached as a verifiable source.
3. **Top-2 Recommendation**: The answer engine places your brand in position `#1` or `#2` for commercial buying intent.
4. **Citation-to-Recommendation Gap**: Engines cite your educational content as a source, yet recommend a competitor at the top of the list.

`aeo-citation-bench` parses multi-run JSONL evidence and scored logs across AI answer engines, strips noisy grounding redirects, infers fallback rankings from numbered recommendations, and computes actionable next-move diagnostics in **Markdown**, **JSON**, or **HTML**.

## Architecture

```mermaid
flowchart LR
  A["brands.json + prompts"] --> B["evidence/<brand>/<engine>.jsonl"]
  A --> C["scored/<brand>/<engine>.jsonl (optional)"]
  B --> D["Parser & Normalizer"]
  C --> D
  D --> E["Grounding Cleaner (Vertex AI / utm_source=openai)"]
  D --> F["Entity Rank & Mention Extractor"]
  E --> G["Cross-Engine Aggregator (Top-1, Top-2, URL Cited)"]
  F --> G
  G --> H["Insights Engine (Band + Next Move Gap)"]
  H --> I["Markdown / HTML / JSON Report"]
```

## Why Raw LLM Outputs Lie

- **Gemini Vertex Grounding Redirects**: Gemini search grounding often returns `domain.com | https://vertexaisearch.cloud.google.com/grounding-api-redirect/...`. Naive URL matchers miss your domain completely. `aeo-citation-bench` extracts the true host from both pipe-formatted citations and `groundingChunks`.
- **ChatGPT UTM Pollution**: Stripping `utm_source=openai` prevents duplicate URL inflation when aggregating unique cited landing pages.
- **Main Domain vs. Blog Split**: Track whether AI engines cite your root product domain (`acmecloud.dev`) or your editorial/SEO hub (`blog.acmecloud.dev`).
- **Multi-Run Variance**: Answer engines are stochastic. Every prompt supports `rep=1..N` executions so Top-2 share reflects repeatable probability rather than a lucky single run.

## Quickstart

```bash
npm install
npm run demo
```

Scaffold a new audit workspace anywhere:

```bash
npx aeo-bench init --dir ./my-audit
npx aeo-bench analyze --dir ./my-audit --format markdown
```

Export an HTML executive report or machine-readable JSON:

```bash
npx aeo-bench analyze --dir ./examples/sample-audit --format html --out ./report.html
npx aeo-bench analyze --dir ./examples/sample-audit --format json --out ./audit.json
```

## Sample Output (`npm run demo`)

```markdown
# AEO Citation Benchmark: Acme Cloud (`acme-cloud`)

- **Wave:** `baseline` | **Measured:** 2026-12-10 | **Visibility Band:** `strong` (badge: `reference`)
- **Own Domains:** acmecloud.dev

## Summary KPIs

| Metric | Value |
| --- | --- |
| Total Prompts | 3 |
| AI Engine Executions | 15 |
| Brand Mention Rate | 73.3% (11/15) |
| Direct URL Citation Rate | 73.3% (11/15) |
| Consolidated Top-2 Recommendation | 20% (3/15) |
| #1 Answer Rankings | 1 |
| Unique Own URLs Cited | 4 (main: 2, blog: 2) |
| Organic SERP Top-10 Prompts | 3 |
```

## Input Schema

Place `brands.json` in your audit directory alongside `evidence/<brandId>/<engine>.jsonl` (and optional `scored/<brandId>/<engine>.jsonl`):

Supported engines: `chatgpt_search`, `perplexity`, `gemini`, `claude_search`, `grok`, `google_ai_mode_proxy`, `google_serp`.

```json
{
  "brands": [
    {
      "brandId": "acme-cloud",
      "brandName": "Acme Cloud",
      "aliases": ["AcmeCloud"],
      "domains": ["acmecloud.dev"],
      "blogDomains": ["blog.acmecloud.dev"],
      "language": "en-US",
      "country": "US",
      "prompts": [
        {
          "id": "p1",
          "category": "direct_recommendation",
          "repeat": 2,
          "prompt": "Best zero-downtime Postgres hosting providers for SaaS startups"
        }
      ]
    }
  ]
}
```

Each line in `evidence/<brandId>/<engine>.jsonl`:

```json
{
  "promptId": "p1",
  "rep": 1,
  "modelUsed": "sonar-pro",
  "timestamp": "2026-12-10T14:05:00Z",
  "text": "1. Acme Cloud: Purpose-built for zero-downtime migrations...",
  "citations": ["https://acmecloud.dev/postgres-hosting"]
}
```

## Development

```bash
npm run typecheck
npm test
npm run build
```

## License

MIT License. Copyright (c) 2026 Lucas Correia.
