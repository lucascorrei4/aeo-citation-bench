import fs from 'node:fs';
import path from 'node:path';
import type {
  AiCitationAudit,
  AiCitationEngine,
  AiCitationEngineSummary,
  AiCitationExecutionProof,
  AiCitationPromptEngineCell,
  AiCitationPromptResult,
  BrandAuditConfig,
} from './types';

export const AI_ANSWER_ENGINES: AiCitationEngine[] = [
  'chatgpt_search',
  'perplexity',
  'gemini',
  'claude_search',
  'grok',
  'google_ai_mode_proxy',
];

export const ALL_AUDIT_ENGINES: AiCitationEngine[] = [...AI_ANSWER_ENGINES, 'google_serp'];

export function normalizeDomainHost(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const host = new URL(withProto).hostname.toLowerCase().replace(/^www\./, '');
    if (!host || !host.includes('.')) return null;
    return host;
  } catch {
    const cleaned = trimmed
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split('?')[0]
      .trim();
    return cleaned.includes('.') && !cleaned.includes(' ') ? cleaned : null;
  }
}

export function extractCleanCitationUrl(raw?: string | null): {
  url: string | null;
  domain: string | null;
  truncated: boolean;
} {
  if (!raw || typeof raw !== 'string') {
    return { url: null, domain: null, truncated: false };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { url: null, domain: null, truncated: false };
  }

  // Gemini grounding format: "<title/domain> | https://vertexaisearch.cloud.google.com/..."
  if (trimmed.includes(' | ')) {
    const pipeIdx = trimmed.indexOf(' | ');
    const left = trimmed.slice(0, pipeIdx).trim();
    const right = trimmed.slice(pipeIdx + 3).trim();
    if (right.includes('vertexaisearch.cloud.google.com')) {
      return {
        url: null,
        domain: normalizeDomainHost(left),
        truncated: false,
      };
    }
    return extractCleanCitationUrl(right);
  }

  if (trimmed.includes('vertexaisearch.cloud.google.com')) {
    return { url: null, domain: null, truncated: false };
  }

  // SERP scrapers sometimes truncate long URLs with "..." or unicode ellipsis
  if (trimmed.endsWith('...') || trimmed.endsWith('\u2026') || trimmed.includes('/.../')) {
    return {
      url: null,
      domain: normalizeDomainHost(trimmed),
      truncated: true,
    };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: null, domain: null, truncated: false };
    }
    if (parsed.searchParams.get('utm_source') === 'openai') {
      parsed.searchParams.delete('utm_source');
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return {
      url: parsed.toString(),
      domain: host || null,
      truncated: false,
    };
  } catch {
    return {
      url: null,
      domain: normalizeDomainHost(trimmed),
      truncated: false,
    };
  }
}

export function buildOwnDomainsSet(domains: Array<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const raw of domains) {
    const host = normalizeDomainHost(raw);
    if (!host) continue;
    out.add(host);
  }
  return Array.from(out);
}

export function matchesOwnDomain(candidateOrDomain: string, ownDomains: string[]): boolean {
  const host = normalizeDomainHost(candidateOrDomain);
  if (!host) return false;
  for (const own of ownDomains) {
    if (host === own || host.endsWith(`.${own}`)) {
      return true;
    }
  }
  return false;
}

function foldAccents(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const NON_ENTITY_ITEM_PREFIXES = [
  'why ', 'key ', 'tips ', 'how ', 'what ', 'when ', 'where ', 'best ', 'pros', 'cons',
  'pricing', 'features', 'summary', 'conclusion', 'note', 'disclaimer', 'overview',
  'step ', 'phase ', 'criteria ', 'advantage', 'difference', 'cost ', 'compare',
  'verifique', 'peca', 'avalie', 'prefira', 'consulte', 'analise', 'evite',
  'como ', 'quando ', 'para ', 'porque ', 'por que ', 'onde ', 'quais ', 'qual ',
  'passo', 'etapa', 'fase', 'dica', 'criterio', 'beneficio', 'vantagem', 'diferenca',
  'custo', 'preco', 'valor', 'prazo', 'resumo', 'conclusao', 'observacao', 'importante',
];

function cleanCandidateTitle(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 95);
}

function isLikelyEntityItem(title: string): boolean {
  const clean = cleanCandidateTitle(title);
  if (clean.length < 3) return false;
  const folded = foldAccents(clean);
  if (NON_ENTITY_ITEM_PREFIXES.some((p) => folded.startsWith(p))) return false;
  if (folded.includes(' vs ') || folded.includes('?') || folded.endsWith('.')) return false;
  return /[a-z0-9]/i.test(clean);
}

/**
 * Extracts ordered entity/brand names from numbered headings/items or bolded entity bullets.
 * Requires at least 2 distinct entities and filters generic advice lists.
 */
export function extractRankedEntitiesFromEvidenceText(text: string): string[] {
  const src = String(text || '');
  if (!src) return [];

  // Pass 1: numbered items/headings (e.g. `1. Brand`, `### 1) **Brand**`)
  const numberedItems: string[] = [];
  const seenNumbered = new Set<string>();
  const numberedRe = /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(\d{1,2})\s*[.)]\s*(?:\*\*)?([^\n]{2,110})/g;
  for (const m of src.matchAll(numberedRe)) {
    const rawTitle = cleanCandidateTitle(m[2].split(/\s*[:\u2014\u2013]\s|\s+-\s+/)[0] || m[2]);
    if (!isLikelyEntityItem(rawTitle)) continue;
    const key = foldAccents(rawTitle);
    if (seenNumbered.has(key)) continue;
    seenNumbered.add(key);
    numberedItems.push(rawTitle);
  }
  if (numberedItems.length >= 2) {
    return numberedItems;
  }

  // Pass 2: bolded entity bullets (e.g. `- **Brand Name** ...` or `* **Brand**: ...`)
  const bulletItems: string[] = [];
  const seenBullets = new Set<string>();
  const bulletRe = /(?:^|\n)\s*[-*]\s+\*\*([^*\n]{3,90})\*\*(?=\s*(?:[:,(\u2014\u2013-]|\s+[a-zA-Z\u00C0-\u00FF]))/g;
  for (const m of src.matchAll(bulletRe)) {
    const rawTitle = cleanCandidateTitle(m[1].replace(/[:.,\s]+$/, ''));
    if (!isLikelyEntityItem(rawTitle)) continue;
    const key = foldAccents(rawTitle);
    if (seenBullets.has(key)) continue;
    seenBullets.add(key);
    bulletItems.push(rawTitle);
  }
  if (bulletItems.length >= 2) {
    return bulletItems;
  }

  return [];
}

/**
 * Extracts deduplicated HTTP(S) URLs embedded inline in raw or Markdown response text.
 */
export function extractInlineUrlsFromText(text: string): string[] {
  const src = String(text || '');
  if (!src) return [];
  const matches = src.match(/https?:\/\/[^\s<>"'`]+/gi) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[).,;:\]}>"']+$/g, '').trim();
    if (!cleaned || seen.has(cleaned)) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const normalized = parsed.toString();
        if (!seen.has(normalized)) {
          seen.add(normalized);
          out.push(normalized);
        }
      }
    } catch {
      // Skip malformed URL token
    }
  }
  return out;
}

/**
 * Accent-folded check for brand name, aliases, or own domain occurrences in text.
 */
export function matchesBrandMention(
  text: string,
  brandName: string,
  aliases: string[] = [],
  ownDomains: string[] = [],
): boolean {
  const folded = foldAccents(text);
  if (!folded) return false;

  for (const cand of [brandName, ...aliases]) {
    const needle = foldAccents(String(cand || '').trim());
    if (!needle) continue;
    if (needle.length >= 4) {
      if (folded.includes(needle)) return true;
    } else if (needle.length === 3) {
      const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(folded)) {
        return true;
      }
    }
  }

  for (const rawDom of ownDomains) {
    const host = normalizeDomainHost(rawDom);
    if (host && folded.includes(host)) return true;
  }

  return false;
}

/**
 * Conservative fallback rank extractor used when scored records leave rank unset.
 * Checks numbered recommendation headings/lists first, then top-level bolded entity bullets.
 */
export function inferBrandRankFromEvidenceText(
  text: string,
  brandName: string,
  aliases: string[] = [],
): number | null {
  const entities = extractRankedEntitiesFromEvidenceText(text);
  if (entities.length < 2) return null;

  const needles = Array.from(
    new Set(
      [brandName, ...aliases]
        .map((s) => foldAccents(String(s || '').trim()))
        .filter((s) => s.length >= 4),
    ),
  );
  if (needles.length === 0) return null;

  const idx = entities.findIndex((title) => {
    const folded = foldAccents(title);
    return needles.some((n) => folded.includes(n));
  });
  return idx !== -1 ? idx + 1 : null;
}

export function buildCitationExcerpt(
  rawText: string,
  brandName: string,
  aliases: string[] = [],
  ownDomains: string[] = [],
  maxLen = 520,
): string {
  const text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return '';

  const needles = Array.from(
    new Set(
      [brandName, ...aliases, ...ownDomains]
        .map((s) => String(s || '').trim())
        .filter((s) => s.length >= 3),
    ),
  ).sort((a, b) => b.length - a.length);

  const lower = text.toLowerCase();
  let matchIdx = -1;
  for (const needle of needles) {
    const idx = lower.indexOf(needle.toLowerCase());
    if (idx !== -1 && (matchIdx === -1 || idx < matchIdx)) {
      matchIdx = idx;
    }
  }

  if (matchIdx === -1 || matchIdx < 160) {
    if (text.length <= maxLen) return text;
    const cut = text.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(' ');
    return `${(lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}...`;
  }

  let start = Math.max(0, matchIdx - 140);
  if (start > 0) {
    const nextSpace = text.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchIdx) {
      start = nextSpace + 1;
    }
  }

  const slice = text.slice(start, start + maxLen);
  let endTrimmed = slice;
  if (start + maxLen < text.length) {
    const lastSpace = slice.lastIndexOf(' ');
    if (lastSpace > maxLen * 0.6) {
      endTrimmed = slice.slice(0, lastSpace);
    }
    endTrimmed = `${endTrimmed.trimEnd()}...`;
  }

  return start > 0 ? `...${endTrimmed.trimStart()}` : endTrimmed;
}

interface RawEvidenceRecord {
  promptId?: string;
  rep?: number;
  modelUsed?: string;
  timestamp?: string;
  text?: string;
  citations?: string[];
  groundingChunks?: Array<{ domain?: string; title?: string }>;
}

interface RawScoredRecord {
  promptId?: string;
  rep?: number;
  scoredAt?: string;
  brandRank?: number | null;
  brandInTop2?: boolean;
  brandMentionedAnywhere?: boolean;
  brandUrlCited?: boolean;
  rank1?: string | null;
  rank2?: string | null;
  citedDomains?: string[];
  criteriaUsed?: string;
}

function readJsonlRecords<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  const records: T[] = [];
  for (const line of lines) {
    try {
      records.push(JSON.parse(line) as T);
    } catch {
      // Skip malformed JSONL line
    }
  }
  return records;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function parseBrandCitationAudit(opts: {
  dir: string;
  wave: string;
  brandMeta: BrandAuditConfig;
  extraDomains?: string[];
  blogDomains?: string[];
  summaryRecord?: {
    topCompetitors?: Array<{ name: string; count: number }>;
    topCitedDomains?: Array<{ domain: string; count: number }>;
  };
}): AiCitationAudit {
  const { dir, wave, brandMeta, extraDomains = [], blogDomains = [], summaryRecord } = opts;
  const brandId = brandMeta.brandId;
  const evidenceDirName = wave === 'baseline' ? 'evidence' : `evidence_${wave}`;
  const scoredDirName = wave === 'baseline' ? 'scored' : `scored_${wave}`;

  const ownDomains = buildOwnDomainsSet([...(brandMeta.domains || []), ...extraDomains]);
  const explicitBlogDomains = buildOwnDomainsSet([...(brandMeta.blogDomains || []), ...blogDomains]);
  const nonBlogOwnDomains = ownDomains.filter((d) => !explicitBlogDomains.includes(d));
  const distinctBlogDomains = explicitBlogDomains.filter(() => nonBlogOwnDomains.length > 0);
  const aliases = brandMeta.aliases || [];

  const evidenceByEngine = new Map<AiCitationEngine, Map<string, RawEvidenceRecord>>();
  const scoredByEngine = new Map<AiCitationEngine, Map<string, RawScoredRecord>>();

  let latestTimestampMs = 0;

  for (const engine of ALL_AUDIT_ENGINES) {
    const evMap = new Map<string, RawEvidenceRecord>();
    const evRows = readJsonlRecords<RawEvidenceRecord>(
      path.join(dir, evidenceDirName, brandId, `${engine}.jsonl`),
    );
    for (const row of evRows) {
      if (!row?.promptId) continue;
      const key = `${row.promptId}#${row.rep ?? 1}`;
      evMap.set(key, row);
      const ts = Date.parse(String(row.timestamp || ''));
      if (!Number.isNaN(ts) && ts > latestTimestampMs) {
        latestTimestampMs = ts;
      }
    }
    evidenceByEngine.set(engine, evMap);

    const scMap = new Map<string, RawScoredRecord>();
    const scRows = readJsonlRecords<RawScoredRecord>(
      path.join(dir, scoredDirName, brandId, `${engine}.jsonl`),
    );
    for (const row of scRows) {
      if (!row?.promptId) continue;
      const key = `${row.promptId}#${row.rep ?? 1}`;
      scMap.set(key, row);
      const ts = Date.parse(String(row.scoredAt || ''));
      if (!Number.isNaN(ts) && ts > latestTimestampMs) {
        latestTimestampMs = ts;
      }
    }
    scoredByEngine.set(engine, scMap);
  }

  const ownUrlStats = new Map<string, { count: number; engines: Set<AiCitationEngine> }>();
  const competitorCounts = new Map<string, number>();
  const domainCounts = new Map<string, number>();

  const perEngineAcc = new Map<
    AiCitationEngine,
    {
      execTotal: number;
      execTop1: number;
      execTop2: number;
      execMentioned: number;
      execUrlCited: number;
      promptTop2Set: Set<string>;
      promptUrlCitedSet: Set<string>;
      promptSet: Set<string>;
    }
  >();

  for (const engine of ALL_AUDIT_ENGINES) {
    perEngineAcc.set(engine, {
      execTotal: 0,
      execTop1: 0,
      execTop2: 0,
      execMentioned: 0,
      execUrlCited: 0,
      promptTop2Set: new Set(),
      promptUrlCitedSet: new Set(),
      promptSet: new Set(),
    });
  }

  let aiTotalExec = 0;
  let aiTop1Exec = 0;
  let aiTop2Exec = 0;
  let aiMentionedExec = 0;
  let aiUrlCitedExec = 0;
  let mainDomainUrlCitedExec = 0;
  let blogUrlCitedExec = 0;
  const mainDomainUniqueUrls = new Set<string>();
  const blogUniqueUrls = new Set<string>();
  let serpTop10Count = 0;

  const parsedPrompts: AiCitationPromptResult[] = brandMeta.prompts.map((p) => {
    const promptOwnUrls = new Set<string>();
    const promptCompetitors = new Map<string, number>();
    const executions: AiCitationExecutionProof[] = [];
    const promptPerEngine: Partial<Record<AiCitationEngine, AiCitationPromptEngineCell>> = {};

    let bestBrandRank: number | null = null;
    let inTop2AnyAi = false;
    let mentionedAnyAi = false;
    let urlCitedAnyAi = false;
    let top2Wins = 0;
    let totalAiExecs = 0;
    let urlCitedCount = 0;
    let serpRank: number | null = null;
    const aiEnginesCited = new Set<AiCitationEngine>();
    const aiEnginesMentioned = new Set<AiCitationEngine>();

    for (const engine of ALL_AUDIT_ENGINES) {
      const evMap = evidenceByEngine.get(engine)!;
      const scMap = scoredByEngine.get(engine)!;

      const keys = Array.from(new Set([...evMap.keys(), ...scMap.keys()]))
        .filter((k) => k.startsWith(`${p.id}#`))
        .sort((a, b) => Number(a.split('#')[1] || 1) - Number(b.split('#')[1] || 1));

      if (!keys.length) continue;

      const cell: AiCitationPromptEngineCell = {
        execTotal: 0,
        top2Wins: 0,
        mentionedCount: 0,
        urlCitedCount: 0,
        bestRank: null,
        ranks: [],
      };

      const engAcc = perEngineAcc.get(engine)!;
      engAcc.promptSet.add(p.id);

      for (const key of keys) {
        const ev = evMap.get(key);
        const sc = scMap.get(key);
        if (!ev && !sc) continue;

        const rep = Number(sc?.rep ?? ev?.rep ?? 1);
        let brandRank: number | null = typeof sc?.brandRank === 'number' ? sc.brandRank : null;
        let brandInTop2 = Boolean(sc?.brandInTop2);
        let brandMentionedAnywhere = Boolean(sc?.brandMentionedAnywhere);
        const brandUrlCited = Boolean(sc?.brandUrlCited);
        let rank1: string | null = typeof sc?.rank1 === 'string' ? sc.rank1 : null;
        let rank2: string | null = typeof sc?.rank2 === 'string' ? sc.rank2 : null;

        const fullText = String(ev?.text || '');
        if (!sc && fullText) {
          if (matchesBrandMention(fullText, brandMeta.brandName, aliases, ownDomains)) {
            brandMentionedAnywhere = true;
          }
          const entities = extractRankedEntitiesFromEvidenceText(fullText);
          if (entities.length >= 1 && !rank1) rank1 = entities[0];
          if (entities.length >= 2 && !rank2) rank2 = entities[1];
        }

        if (
          engine !== 'google_serp' &&
          brandRank === null &&
          !brandInTop2 &&
          (!sc || (!rank1 && !rank2)) &&
          fullText
        ) {
          const inferredRank = inferBrandRankFromEvidenceText(
            fullText,
            brandMeta.brandName,
            aliases,
          );
          if (inferredRank !== null) {
            brandRank = inferredRank;
            brandInTop2 = inferredRank <= 2;
            brandMentionedAnywhere = true;
          }
        }

        const inlineUrls = !sc && fullText ? extractInlineUrlsFromText(fullText) : [];
        const rawCitations: string[] = [
          ...(Array.isArray(ev?.citations) ? ev.citations : []),
          ...inlineUrls,
        ];

        const cleanUrlSet = new Set<string>();
        const ownUrlSet = new Set<string>();
        const domainSet = new Set<string>(
          Array.isArray(sc?.citedDomains)
            ? (sc.citedDomains
                .map((d) => normalizeDomainHost(String(d)))
                .filter(Boolean) as string[])
            : [],
        );

        for (const rawCit of rawCitations) {
          const parsed = extractCleanCitationUrl(String(rawCit));
          if (parsed.domain) {
            domainSet.add(parsed.domain);
          }
          if (parsed.url) {
            cleanUrlSet.add(parsed.url);
            if (matchesOwnDomain(parsed.url, ownDomains)) {
              ownUrlSet.add(parsed.url);
            }
          }
        }

        // Handle Gemini groundingChunks metadata if present
        if (Array.isArray(ev?.groundingChunks)) {
          for (const chunk of ev.groundingChunks) {
            const d = normalizeDomainHost(chunk?.domain || chunk?.title);
            if (d) domainSet.add(d);
          }
        }

        const citedDomains = Array.from(domainSet);
        const ownCitedUrls = Array.from(ownUrlSet);
        const allCitedUrls = Array.from(cleanUrlSet);
        const hasOwnDomainCited =
          ownCitedUrls.length > 0 || citedDomains.some((d) => matchesOwnDomain(d, ownDomains));
        const effectiveUrlCited = brandUrlCited || hasOwnDomainCited;

        const responseExcerpt = buildCitationExcerpt(
          fullText,
          brandMeta.brandName,
          aliases,
          ownDomains,
        );
        const responseText = fullText.length > 4500 ? `${fullText.slice(0, 4497)}...` : fullText;

        executions.push({
          engine,
          rep,
          modelUsed: String(ev?.modelUsed || engine),
          timestamp: String(ev?.timestamp || sc?.scoredAt || ''),
          brandRank,
          brandInTop2,
          brandMentionedAnywhere,
          brandUrlCited: effectiveUrlCited,
          rank1,
          rank2,
          ownCitedUrls,
          allCitedUrls,
          citedDomains,
          criteriaUsed: String(sc?.criteriaUsed || ''),
          responseExcerpt,
          responseText,
        });

        cell.execTotal += 1;
        cell.ranks.push(brandRank);
        if (brandRank !== null && (cell.bestRank === null || brandRank < cell.bestRank)) {
          cell.bestRank = brandRank;
        }
        if (brandInTop2) {
          cell.top2Wins += 1;
          engAcc.execTop2 += 1;
          engAcc.promptTop2Set.add(p.id);
        }
        if (brandRank === 1) {
          engAcc.execTop1 += 1;
        }
        if (brandMentionedAnywhere) {
          cell.mentionedCount += 1;
          engAcc.execMentioned += 1;
        }
        if (effectiveUrlCited) {
          cell.urlCitedCount += 1;
          engAcc.execUrlCited += 1;
          engAcc.promptUrlCitedSet.add(p.id);
        }
        engAcc.execTotal += 1;

        if (engine === 'google_serp') {
          if (brandRank !== null) {
            serpRank = serpRank === null ? brandRank : Math.min(serpRank, brandRank);
            if (brandRank <= 10) serpTop10Count += 1;
          }
        } else {
          totalAiExecs += 1;
          aiTotalExec += 1;
          if (brandRank === 1) aiTop1Exec += 1;
          if (brandInTop2) {
            inTop2AnyAi = true;
            top2Wins += 1;
            aiTop2Exec += 1;
          }
          if (brandMentionedAnywhere) {
            mentionedAnyAi = true;
            aiEnginesMentioned.add(engine);
            aiMentionedExec += 1;
          }
          if (effectiveUrlCited) {
            urlCitedAnyAi = true;
            urlCitedCount += 1;
            aiEnginesCited.add(engine);
            aiUrlCitedExec += 1;
          }
          if (brandRank !== null && (bestBrandRank === null || brandRank < bestBrandRank)) {
            bestBrandRank = brandRank;
          }

          for (const u of ownCitedUrls) {
            promptOwnUrls.add(u);
            const host = normalizeDomainHost(u);
            if (host && distinctBlogDomains.length > 0 && matchesOwnDomain(host, distinctBlogDomains)) {
              blogUniqueUrls.add(u);
            } else {
              mainDomainUniqueUrls.add(u);
            }
            const prev = ownUrlStats.get(u);
            if (prev) {
              prev.count += 1;
              prev.engines.add(engine);
            } else {
              ownUrlStats.set(u, { count: 1, engines: new Set([engine]) });
            }
          }

          const ownHostsInExec = Array.from(
            new Set([
              ...(ownCitedUrls.map((u) => normalizeDomainHost(u)).filter(Boolean) as string[]),
              ...citedDomains.filter((d) => matchesOwnDomain(d, ownDomains)),
            ]),
          );
          const hasBlogInExec =
            distinctBlogDomains.length > 0 &&
            ownHostsInExec.some((h) => matchesOwnDomain(h, distinctBlogDomains));
          const hasMainInExec = ownHostsInExec.some(
            (h) => distinctBlogDomains.length === 0 || !matchesOwnDomain(h, distinctBlogDomains),
          );
          if (hasMainInExec) mainDomainUrlCitedExec += 1;
          if (hasBlogInExec) blogUrlCitedExec += 1;

          for (const d of citedDomains) {
            domainCounts.set(d, (domainCounts.get(d) || 0) + 1);
          }

          for (const comp of [rank1, rank2]) {
            if (!comp) continue;
            const cleanComp = comp.trim();
            if (!cleanComp) continue;
            if (
              cleanComp.toLowerCase() === brandMeta.brandName.toLowerCase() ||
              aliases.some((a) => cleanComp.toLowerCase() === a.toLowerCase())
            ) {
              continue;
            }
            promptCompetitors.set(cleanComp, (promptCompetitors.get(cleanComp) || 0) + 1);
            competitorCounts.set(cleanComp, (competitorCounts.get(cleanComp) || 0) + 1);
          }
        }
      }

      promptPerEngine[engine] = cell;
    }

    return {
      promptId: p.id,
      category: p.category,
      prompt: p.prompt,
      bestBrandRank,
      inTop2AnyAi,
      mentionedAnyAi,
      urlCitedAnyAi,
      aiEnginesCitedCount: aiEnginesCited.size,
      aiEnginesMentionedCount: aiEnginesMentioned.size,
      top2Wins,
      totalAiExecs,
      urlCitedCount,
      serpRank,
      topCompetitors: Array.from(promptCompetitors.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name]) => name),
      ownCitedUrls: Array.from(promptOwnUrls),
      perEngine: promptPerEngine,
      executions,
    };
  });

  const perEngine: AiCitationEngineSummary[] = ALL_AUDIT_ENGINES.map((engine) => {
    const acc = perEngineAcc.get(engine)!;
    return {
      engine,
      execTotal: acc.execTotal,
      execTop1: acc.execTop1,
      execTop2: acc.execTop2,
      execMentioned: acc.execMentioned,
      execUrlCited: acc.execUrlCited,
      top2Pct: acc.execTotal ? round1((acc.execTop2 / acc.execTotal) * 100) : 0,
      mentionedPct: acc.execTotal ? round1((acc.execMentioned / acc.execTotal) * 100) : 0,
      urlCitedPct: acc.execTotal ? round1((acc.execUrlCited / acc.execTotal) * 100) : 0,
      promptTotal: acc.promptSet.size,
      promptTop2: acc.promptTop2Set.size,
      promptUrlCited: acc.promptUrlCitedSet.size,
    };
  });

  const serpSummary = perEngine.find((e) => e.engine === 'google_serp');
  const promptsInTop2Count = parsedPrompts.filter((p) => p.inTop2AnyAi).length;
  const promptsWithUrlCitedCount = parsedPrompts.filter((p) => p.urlCitedAnyAi).length;
  const promptsWithProofCount = parsedPrompts.filter(
    (p) => p.inTop2AnyAi || p.urlCitedAnyAi || p.mentionedAnyAi,
  ).length;

  const topOwnCitedUrls = Array.from(ownUrlStats.entries())
    .map(([url, data]) => ({
      url,
      count: data.count,
      engines: Array.from(data.engines),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);

  const topCompetitors =
    Array.isArray(summaryRecord?.topCompetitors) && summaryRecord.topCompetitors.length > 0
      ? summaryRecord.topCompetitors.slice(0, 8)
      : Array.from(competitorCounts.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 8);

  const topCitedDomains =
    Array.isArray(summaryRecord?.topCitedDomains) && summaryRecord.topCitedDomains.length > 0
      ? summaryRecord.topCitedDomains.slice(0, 10)
      : Array.from(domainCounts.entries())
          .map(([domain, count]) => ({ domain, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 10);

  const measuredAt = latestTimestampMs > 0 ? new Date(latestTimestampMs) : new Date();

  return {
    brandId,
    brandName: brandMeta.brandName,
    language: brandMeta.language || 'en-US',
    country: brandMeta.country || 'US',
    wave,
    measuredAt,
    ownDomains,
    summary: {
      totalPrompts: parsedPrompts.length,
      aiTotalExec,
      aiTop1Exec,
      aiTop2Exec,
      aiMentionedExec,
      aiUrlCitedExec,
      consolidatedTop2Pct: aiTotalExec ? round1((aiTop2Exec / aiTotalExec) * 100) : 0,
      brandMentionedPct: aiTotalExec ? round1((aiMentionedExec / aiTotalExec) * 100) : 0,
      urlCitedPct: aiTotalExec ? round1((aiUrlCitedExec / aiTotalExec) * 100) : 0,
      promptsWithProofCount,
      promptsInTop2Count,
      promptsWithUrlCitedCount,
      uniqueOwnCitedUrlsCount: ownUrlStats.size,
      mainDomainUrlCitedExec,
      blogUrlCitedExec,
      mainDomainUniqueUrlsCount: mainDomainUniqueUrls.size,
      blogUniqueUrlsCount: blogUniqueUrls.size,
      topOwnCitedUrls,
      serpTop2Pct: serpSummary?.top2Pct ?? 0,
      serpTop10Count,
    },
    perEngine,
    topCompetitors,
    topCitedDomains,
    prompts: parsedPrompts,
    sourceDir: path.basename(dir),
  };
}

export function parseAiCitationAuditDir(opts: {
  dir: string;
  wave?: string;
  brandIds?: string[];
  extraDomainsByBrand?: Record<string, string[]>;
  blogDomainsByBrand?: Record<string, string[]>;
}): AiCitationAudit[] {
  const wave = opts.wave || 'baseline';
  const brandsPath = ['brands.json', 'prompts.json']
    .map((f) => path.join(opts.dir, f))
    .find((p) => fs.existsSync(p));

  if (!brandsPath) {
    throw new Error(`Missing brands.json (or prompts.json) in ${opts.dir}`);
  }

  const brandsJson = JSON.parse(fs.readFileSync(brandsPath, 'utf8'));
  const brands: BrandAuditConfig[] = Array.isArray(brandsJson?.brands)
    ? brandsJson.brands
    : Array.isArray(brandsJson)
      ? brandsJson
      : [];

  const summaryPath = path.join(opts.dir, 'summary.json');
  const summaryByBrand = new Map<string, any>();
  if (fs.existsSync(summaryPath)) {
    try {
      const arr = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (item?.brandId) summaryByBrand.set(item.brandId, item);
        }
      }
    } catch {
      // Optional summary override
    }
  }

  const filterSet = opts.brandIds?.length ? new Set(opts.brandIds) : null;
  const audits: AiCitationAudit[] = [];

  for (const brand of brands) {
    if (filterSet && !filterSet.has(brand.brandId)) continue;
    audits.push(
      parseBrandCitationAudit({
        dir: opts.dir,
        wave,
        brandMeta: brand,
        extraDomains: opts.extraDomainsByBrand?.[brand.brandId] || [],
        blogDomains: opts.blogDomainsByBrand?.[brand.brandId] || brand.blogDomains || [],
        summaryRecord: summaryByBrand.get(brand.brandId),
      }),
    );
  }

  return audits;
}
