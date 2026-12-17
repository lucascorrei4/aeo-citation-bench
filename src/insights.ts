import type {
  AiCitationAudit,
  AiCitationEngine,
  AiCitationEngineSummary,
  AiCitationNextMove,
  AiCitationPromptResult,
  AiCitationWeeklyProof,
  AiVisibilityBadge,
  AiVisibilityBand,
} from './types';

const AI_ENGINE_ORDER: AiCitationEngine[] = [
  'perplexity',
  'claude_search',
  'grok',
  'google_ai_mode_proxy',
  'chatgpt_search',
  'gemini',
];

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Classifies AI visibility into presentation bands and phase badges:
 * - strong: citedPct >= 25 || top2Pct >= 15
 * - emerging: 10 <= citedPct < 25 && top2Pct < 15
 * - building: citedPct < 10 && top2Pct < 15
 * Badge is `reference` when top2Pct >= 40 || citedPct >= 50.
 */
export function classifyAiVisibilityBand(params: {
  citedPct: number;
  top2Pct: number;
}): { band: AiVisibilityBand; badge: AiVisibilityBadge } {
  const citedPct = Number.isFinite(params.citedPct) ? params.citedPct : 0;
  const top2Pct = Number.isFinite(params.top2Pct) ? params.top2Pct : 0;

  let band: AiVisibilityBand;
  if (citedPct >= 25 || top2Pct >= 15) {
    band = 'strong';
  } else if (citedPct >= 10) {
    band = 'emerging';
  } else {
    band = 'building';
  }

  let badge: AiVisibilityBadge;
  if (top2Pct >= 40 || citedPct >= 50) {
    badge = 'reference';
  } else if (band === 'strong') {
    badge = 'competitive';
  } else if (band === 'emerging') {
    badge = 'emerging';
  } else {
    badge = 'building';
  }

  return { band, badge };
}

/**
 * Selects the single strongest verified AI query proof from an audit
 * (prioritizing #1 rankings, total Top-2 wins, and clean own cited URLs).
 */
export function pickBestProof(
  audit: Pick<AiCitationAudit, 'prompts'> | null | undefined,
): AiCitationWeeklyProof | null {
  const prompts = audit?.prompts;
  if (!Array.isArray(prompts) || prompts.length === 0) return null;

  let best: AiCitationWeeklyProof | null = null;
  let bestScore = -1;

  for (const p of prompts as AiCitationPromptResult[]) {
    const hasAnyProof = p.top2Wins > 0 || p.urlCitedCount > 0 || p.mentionedAnyAi;
    if (!hasAnyProof) continue;

    const enginesTop1: AiCitationEngine[] = [];
    const enginesTop2: AiCitationEngine[] = [];
    const enginesCited: AiCitationEngine[] = [];

    for (const eng of AI_ENGINE_ORDER) {
      const cell = p.perEngine?.[eng];
      if (!cell || cell.execTotal === 0) continue;
      if (cell.bestRank === 1) enginesTop1.push(eng);
      if (cell.top2Wins > 0) enginesTop2.push(eng);
      if (cell.urlCitedCount > 0) enginesCited.push(eng);
    }

    const ownUrls = Array.isArray(p.ownCitedUrls) ? p.ownCitedUrls.slice(0, 3) : [];

    const categoryBonus =
      p.category === 'direct_recommendation' ? 50 : p.category === 'proof' ? 25 : 0;
    const score =
      enginesTop1.length * 10_000 +
      p.top2Wins * 1_000 +
      enginesCited.length * 200 +
      (ownUrls.length > 0 ? 150 : 0) +
      p.urlCitedCount * 20 +
      categoryBonus;

    if (score > bestScore) {
      bestScore = score;
      best = {
        promptId: p.promptId,
        category: p.category,
        prompt: p.prompt,
        bestBrandRank: p.bestBrandRank,
        top2Wins: p.top2Wins,
        totalAiExecs: p.totalAiExecs,
        enginesTop1,
        enginesTop2,
        enginesCited,
        ownCitedUrls: ownUrls,
      };
    }
  }

  return best;
}

/**
 * Derives one concrete, data-backed next AEO optimization move with gap arithmetic.
 */
export function deriveNextAiMove(
  audit: Pick<AiCitationAudit, 'summary' | 'perEngine'> | null | undefined,
): AiCitationNextMove | null {
  if (!audit?.summary || !Array.isArray(audit.perEngine)) return null;
  const { summary } = audit;
  if (!summary.aiTotalExec || summary.aiTotalExec <= 0) return null;

  const aiEngines: AiCitationEngineSummary[] = audit.perEngine.filter(
    (e) => e.engine !== 'google_serp' && e.execTotal > 0,
  );
  if (aiEngines.length === 0) return null;

  const sortedDesc = [...aiEngines].sort((a, b) => {
    if (b.top2Pct !== a.top2Pct) return b.top2Pct - a.top2Pct;
    return b.urlCitedPct - a.urlCitedPct;
  });

  const strongest = sortedDesc[0];
  const weakest = sortedDesc[sortedDesc.length - 1];
  const gapPct = round1(Math.max(0, summary.urlCitedPct - summary.consolidatedTop2Pct));

  if (summary.aiTop2Exec === 0 && summary.aiUrlCitedExec === 0) {
    return {
      kind: 'zero_visibility',
      weakestEngine: weakest.engine,
      weakestTop2Pct: weakest.top2Pct,
      weakestUrlCitedPct: weakest.urlCitedPct,
      strongestEngine: strongest.engine,
      strongestTop2Pct: strongest.top2Pct,
      citationPct: summary.urlCitedPct,
      top2Pct: summary.consolidatedTop2Pct,
      gapPct,
      engineGapPct: 0,
      engineToLeaderGapPct: 0,
      totalPrompts: summary.totalPrompts,
      totalAiExecs: summary.aiTotalExec,
    };
  }

  const engineWithBiggestCitationGap = [...aiEngines]
    .filter((e) => e.urlCitedPct > e.top2Pct)
    .sort((a, b) => b.urlCitedPct - b.top2Pct - (a.urlCitedPct - a.top2Pct))[0];

  if (
    gapPct >= 8 ||
    (engineWithBiggestCitationGap &&
      engineWithBiggestCitationGap.urlCitedPct - engineWithBiggestCitationGap.top2Pct >= 15)
  ) {
    const focusEngine =
      weakest.urlCitedPct > weakest.top2Pct
        ? weakest
        : engineWithBiggestCitationGap || weakest;
    const engineGapPct = round1(Math.max(0, focusEngine.urlCitedPct - focusEngine.top2Pct));
    const engineToLeaderGapPct = round1(Math.max(0, strongest.top2Pct - focusEngine.top2Pct));
    return {
      kind: 'citation_to_recommendation_gap',
      weakestEngine: focusEngine.engine,
      weakestTop2Pct: focusEngine.top2Pct,
      weakestUrlCitedPct: focusEngine.urlCitedPct,
      strongestEngine: strongest.engine,
      strongestTop2Pct: strongest.top2Pct,
      citationPct: summary.urlCitedPct,
      top2Pct: summary.consolidatedTop2Pct,
      gapPct,
      engineGapPct,
      engineToLeaderGapPct,
      totalPrompts: summary.totalPrompts,
      totalAiExecs: summary.aiTotalExec,
    };
  }

  if (strongest.top2Pct <= weakest.top2Pct) {
    return null;
  }

  const engineGapPct = round1(Math.max(0, weakest.urlCitedPct - weakest.top2Pct));
  const engineToLeaderGapPct = round1(Math.max(0, strongest.top2Pct - weakest.top2Pct));
  return {
    kind: 'weakest_engine_gap',
    weakestEngine: weakest.engine,
    weakestTop2Pct: weakest.top2Pct,
    weakestUrlCitedPct: weakest.urlCitedPct,
    strongestEngine: strongest.engine,
    strongestTop2Pct: strongest.top2Pct,
    citationPct: summary.urlCitedPct,
    top2Pct: summary.consolidatedTop2Pct,
    gapPct,
    engineGapPct,
    engineToLeaderGapPct,
    totalPrompts: summary.totalPrompts,
    totalAiExecs: summary.aiTotalExec,
  };
}

export function isVisibilityHeroReady(
  summary:
    | Pick<AiCitationAudit['summary'], 'aiTotalExec' | 'urlCitedPct' | 'consolidatedTop2Pct' | 'aiTop1Exec'>
    | null
    | undefined,
): boolean {
  if (!summary || !summary.aiTotalExec || summary.aiTotalExec <= 0) return false;
  return summary.urlCitedPct >= 15 && summary.consolidatedTop2Pct >= 4 && summary.aiTop1Exec >= 3;
}
