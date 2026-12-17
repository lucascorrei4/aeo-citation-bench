import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import {
  classifyAiVisibilityBand,
  deriveNextAiMove,
  extractCleanCitationUrl,
  normalizeDomainHost,
  parseAiCitationAuditDir,
  pickBestProof,
  renderHtmlReport,
  renderMarkdownReport,
} from '../src/index';

test('normalizeDomainHost strips protocol, www, paths, and handles bare hosts', () => {
  assert.equal(normalizeDomainHost('https://www.AcmeCloud.dev/blog/post?x=1'), 'acmecloud.dev');
  assert.equal(normalizeDomainHost('blog.acmecloud.dev'), 'blog.acmecloud.dev');
  assert.equal(normalizeDomainHost('invalid'), null);
  assert.equal(normalizeDomainHost(''), null);
});

test('extractCleanCitationUrl handles Gemini Vertex grounding redirects and utm_source=openai', () => {
  const vertexPipe = extractCleanCitationUrl(
    'blog.acmecloud.dev | https://vertexaisearch.cloud.google.com/grounding-api-redirect/TOKEN123',
  );
  assert.deepEqual(vertexPipe, {
    url: null,
    domain: 'blog.acmecloud.dev',
    truncated: false,
  });

  const vertexRaw = extractCleanCitationUrl(
    'https://vertexaisearch.cloud.google.com/grounding-api-redirect/TOKEN456',
  );
  assert.deepEqual(vertexRaw, { url: null, domain: null, truncated: false });

  const openaiUrl = extractCleanCitationUrl(
    'https://www.acmecloud.dev/guides/aeo?utm_source=openai&ref=1',
  );
  assert.equal(openaiUrl.domain, 'acmecloud.dev');
  assert.equal(openaiUrl.url, 'https://www.acmecloud.dev/guides/aeo?ref=1');

  const truncated = extractCleanCitationUrl('https://acmecloud.dev/docs/long-slug...');
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.url, null);
  assert.equal(truncated.domain, 'acmecloud.dev');
});

test('classifyAiVisibilityBand enforces strong, emerging, building, and reference thresholds', () => {
  assert.deepEqual(classifyAiVisibilityBand({ citedPct: 55, top2Pct: 20 }), {
    band: 'strong',
    badge: 'reference',
  });
  assert.deepEqual(classifyAiVisibilityBand({ citedPct: 28, top2Pct: 10 }), {
    band: 'strong',
    badge: 'competitive',
  });
  assert.deepEqual(classifyAiVisibilityBand({ citedPct: 15, top2Pct: 8 }), {
    band: 'emerging',
    badge: 'emerging',
  });
  assert.deepEqual(classifyAiVisibilityBand({ citedPct: 5, top2Pct: 2 }), {
    band: 'building',
    badge: 'building',
  });
});

test('deriveNextAiMove identifies citation-to-recommendation gap, weakest engine gap, and zero visibility', () => {
  const zeroMove = deriveNextAiMove({
    summary: {
      totalPrompts: 10,
      aiTotalExec: 30,
      aiTop1Exec: 0,
      aiTop2Exec: 0,
      aiMentionedExec: 0,
      aiUrlCitedExec: 0,
      consolidatedTop2Pct: 0,
      brandMentionedPct: 0,
      urlCitedPct: 0,
      promptsWithProofCount: 0,
      promptsInTop2Count: 0,
      promptsWithUrlCitedCount: 0,
      uniqueOwnCitedUrlsCount: 0,
      mainDomainUrlCitedExec: 0,
      blogUrlCitedExec: 0,
      mainDomainUniqueUrlsCount: 0,
      blogUniqueUrlsCount: 0,
      topOwnCitedUrls: [],
      serpTop2Pct: 0,
      serpTop10Count: 0,
    },
    perEngine: [
      {
        engine: 'perplexity',
        execTotal: 15,
        execTop1: 0,
        execTop2: 0,
        execMentioned: 0,
        execUrlCited: 0,
        top2Pct: 0,
        mentionedPct: 0,
        urlCitedPct: 0,
        promptTotal: 10,
        promptTop2: 0,
        promptUrlCited: 0,
      },
    ],
  });
  assert.equal(zeroMove?.kind, 'zero_visibility');

  const citationGap = deriveNextAiMove({
    summary: {
      totalPrompts: 10,
      aiTotalExec: 40,
      aiTop1Exec: 2,
      aiTop2Exec: 4,
      aiMentionedExec: 18,
      aiUrlCitedExec: 16,
      consolidatedTop2Pct: 10,
      brandMentionedPct: 45,
      urlCitedPct: 40,
      promptsWithProofCount: 6,
      promptsInTop2Count: 3,
      promptsWithUrlCitedCount: 6,
      uniqueOwnCitedUrlsCount: 4,
      mainDomainUrlCitedExec: 6,
      blogUrlCitedExec: 10,
      mainDomainUniqueUrlsCount: 2,
      blogUniqueUrlsCount: 2,
      topOwnCitedUrls: [],
      serpTop2Pct: 20,
      serpTop10Count: 6,
    },
    perEngine: [
      {
        engine: 'perplexity',
        execTotal: 20,
        execTop1: 2,
        execTop2: 4,
        execMentioned: 12,
        execUrlCited: 10,
        top2Pct: 20,
        mentionedPct: 60,
        urlCitedPct: 50,
        promptTotal: 10,
        promptTop2: 3,
        promptUrlCited: 6,
      },
      {
        engine: 'gemini',
        execTotal: 20,
        execTop1: 0,
        execTop2: 0,
        execMentioned: 6,
        execUrlCited: 6,
        top2Pct: 0,
        mentionedPct: 30,
        urlCitedPct: 30,
        promptTotal: 10,
        promptTop2: 0,
        promptUrlCited: 4,
      },
    ],
  });
  assert.equal(citationGap?.kind, 'citation_to_recommendation_gap');
  assert.equal(citationGap?.gapPct, 30);
  assert.equal(citationGap?.weakestEngine, 'gemini');
});

test('parseAiCitationAuditDir parses sample-audit across 6 engines and renders Markdown + HTML', () => {
  const sampleDir = path.resolve(__dirname, '..', 'examples', 'sample-audit');
  const audits = parseAiCitationAuditDir({ dir: sampleDir });
  assert.equal(audits.length, 1);

  const audit = audits[0];
  assert.equal(audit.brandId, 'acme-cloud');
  assert.equal(audit.summary.totalPrompts, 3);
  assert.equal(audit.summary.aiTotalExec, 15);
  assert.ok(audit.summary.brandMentionedPct > 50);
  assert.ok(audit.summary.urlCitedPct > 50);
  assert.ok(audit.summary.consolidatedTop2Pct > 0);
  assert.ok(audit.summary.aiTop1Exec >= 1);
  assert.ok(audit.summary.uniqueOwnCitedUrlsCount >= 3);
  assert.equal(audit.summary.serpTop10Count, 3);

  const geminiSummary = audit.perEngine.find((e) => e.engine === 'gemini');
  assert.equal(geminiSummary?.execTotal, 3);
  assert.equal(geminiSummary?.execUrlCited, 2);

  const proof = pickBestProof(audit);
  assert.equal(proof?.promptId, 'p1');

  const md = renderMarkdownReport(audit);
  assert.ok(md.includes('AEO Citation Benchmark: Acme Cloud'));
  assert.ok(md.includes('Per-Engine Breakdown'));
  assert.ok(!md.includes('\u2014'));
  assert.ok(!md.includes('\u2013'));

  const html = renderHtmlReport(audit);
  assert.ok(html.includes('<!doctype html>'));
  assert.ok(html.includes('Acme Cloud'));
});
