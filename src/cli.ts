#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseAiCitationAuditDir } from './parser';
import { renderHtmlReport, renderMarkdownReport } from './reporter';

export * from './types';
export * from './parser';
export * from './insights';
export * from './reporter';

function printHelp(): void {
  console.log(`
aeo-citation-bench - Cross-engine AEO and AI citation benchmark CLI

Usage:
  aeo-bench analyze --dir <path> [options]
  aeo-bench init --dir <path>

Commands:
  analyze   Parse JSONL evidence/scored logs and generate AEO visibility reports
  init      Scaffold a starter audit workspace with brands.json and sample JSONL

Options:
  --dir <path>             Audit directory containing brands.json (default: .)
  --brand <id>             Filter to one or more comma-separated brand IDs
  --wave <name>            Audit wave name (default: baseline)
  --format <fmt>           Output format: markdown | json | html (default: markdown)
  --out <file>             Write output to file instead of stdout
  -h, --help               Show this help message
`.trim());
}

function getArgValue(argv: string[], flag: string): string | undefined {
  const eq = argv.find((a) => a.startsWith(`--${flag}=`));
  if (eq) return eq.slice(flag.length + 3);
  const idx = argv.indexOf(`--${flag}`);
  if (idx !== -1 && argv[idx + 1] && !argv[idx + 1].startsWith('--')) {
    return argv[idx + 1];
  }
  return undefined;
}

function scaffoldStarterDir(targetDir: string): void {
  const abs = path.resolve(targetDir);
  const brandId = 'acme-cloud';
  fs.mkdirSync(path.join(abs, 'evidence', brandId), { recursive: true });
  fs.mkdirSync(path.join(abs, 'scored', brandId), { recursive: true });

  const brandsConfig = {
    brands: [
      {
        brandId,
        brandName: 'Acme Cloud',
        aliases: ['AcmeCloud'],
        domains: ['acmecloud.dev'],
        blogDomains: ['blog.acmecloud.dev'],
        language: 'en-US',
        country: 'US',
        prompts: [
          {
            id: 'p1',
            category: 'direct_recommendation',
            repeat: 2,
            prompt: 'Best zero-downtime Postgres hosting providers for SaaS startups',
          },
        ],
      },
    ],
  };

  fs.writeFileSync(path.join(abs, 'brands.json'), JSON.stringify(brandsConfig, null, 2), 'utf8');

  const sampleEvidence = {
    promptId: 'p1',
    rep: 1,
    modelUsed: 'perplexity-sonar-pro',
    timestamp: new Date().toISOString(),
    text: '1. Acme Cloud: Built for zero-downtime Postgres migrations.\n2. Neon: Serverless Postgres branching.',
    citations: ['https://blog.acmecloud.dev/zero-downtime-postgres-migrations'],
  };
  const sampleScored = {
    promptId: 'p1',
    rep: 1,
    scoredAt: new Date().toISOString(),
    brandRank: 1,
    brandInTop2: true,
    brandMentionedAnywhere: true,
    brandUrlCited: true,
    rank1: 'Acme Cloud',
    rank2: 'Neon',
    criteriaUsed: 'numbered_recommendation',
  };

  fs.writeFileSync(
    path.join(abs, 'evidence', brandId, 'perplexity.jsonl'),
    `${JSON.stringify(sampleEvidence)}\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(abs, 'scored', brandId, 'perplexity.jsonl'),
    `${JSON.stringify(sampleScored)}\n`,
    'utf8',
  );

  console.log(`Initialized starter AEO audit workspace at: ${abs}`);
}

function main(): void {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }

  const command = argv[0];
  if (command === 'init') {
    const dir = getArgValue(argv.slice(1), 'dir') || './aeo-audit';
    scaffoldStarterDir(dir);
    return;
  }

  if (command !== 'analyze') {
    console.error(`Unknown command "${command}". Run with --help for usage.`);
    process.exit(1);
  }

  const dir = path.resolve(getArgValue(argv.slice(1), 'dir') || '.');
  const brandFilter = getArgValue(argv.slice(1), 'brand');
  const wave = getArgValue(argv.slice(1), 'wave') || 'baseline';
  const format = (getArgValue(argv.slice(1), 'format') || 'markdown').toLowerCase();
  const outFile = getArgValue(argv.slice(1), 'out');

  const audits = parseAiCitationAuditDir({
    dir,
    wave,
    brandIds: brandFilter ? brandFilter.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
  });

  if (audits.length === 0) {
    console.error('No matching brands found in audit directory.');
    process.exit(1);
  }

  let output = '';
  if (format === 'json') {
    output = JSON.stringify(audits.length === 1 ? audits[0] : audits, null, 2);
  } else if (format === 'html') {
    output = audits.map((a) => renderHtmlReport(a)).join('\n');
  } else {
    output = audits.map((a) => renderMarkdownReport(a)).join('\n---\n\n');
  }

  if (outFile) {
    const resolvedOut = path.resolve(outFile);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, output, 'utf8');
    console.log(`Report written to ${resolvedOut}`);
  } else {
    console.log(output);
  }
}

if (require.main === module) {
  main();
}
