export type AiCitationEngine =
  | 'chatgpt_search'
  | 'perplexity'
  | 'gemini'
  | 'claude_search'
  | 'grok'
  | 'google_ai_mode_proxy'
  | 'google_serp';

export interface AiCitationEngineSummary {
  engine: AiCitationEngine;
  execTotal: number;
  execTop1: number;
  execTop2: number;
  execMentioned: number;
  execUrlCited: number;
  top2Pct: number;
  mentionedPct: number;
  urlCitedPct: number;
  promptTotal: number;
  promptTop2: number;
  promptUrlCited: number;
}

export interface AiCitationExecutionProof {
  engine: AiCitationEngine;
  rep: number;
  modelUsed: string;
  timestamp: string;
  brandRank: number | null;
  brandInTop2: boolean;
  brandMentionedAnywhere: boolean;
  brandUrlCited: boolean;
  rank1: string | null;
  rank2: string | null;
  ownCitedUrls: string[];
  allCitedUrls: string[];
  citedDomains: string[];
  criteriaUsed: string;
  responseExcerpt: string;
  responseText: string;
}

export interface AiCitationPromptEngineCell {
  execTotal: number;
  top2Wins: number;
  mentionedCount: number;
  urlCitedCount: number;
  bestRank: number | null;
  ranks: Array<number | null>;
}

export interface AiCitationPromptResult {
  promptId: string;
  category: string;
  prompt: string;
  bestBrandRank: number | null;
  inTop2AnyAi: boolean;
  mentionedAnyAi: boolean;
  urlCitedAnyAi: boolean;
  aiEnginesCitedCount: number;
  aiEnginesMentionedCount: number;
  top2Wins: number;
  totalAiExecs: number;
  urlCitedCount: number;
  serpRank: number | null;
  topCompetitors: string[];
  ownCitedUrls: string[];
  perEngine: Partial<Record<AiCitationEngine, AiCitationPromptEngineCell>>;
  executions: AiCitationExecutionProof[];
}

export interface AiCitationWeeklyProof {
  promptId: string;
  category: string;
  prompt: string;
  bestBrandRank: number | null;
  top2Wins: number;
  totalAiExecs: number;
  enginesTop1: AiCitationEngine[];
  enginesTop2: AiCitationEngine[];
  enginesCited: AiCitationEngine[];
  ownCitedUrls: string[];
}

export type AiVisibilityBand = 'strong' | 'emerging' | 'building';
export type AiVisibilityBadge = 'reference' | 'competitive' | 'emerging' | 'building';

export interface AiCitationNextMove {
  kind: 'citation_to_recommendation_gap' | 'weakest_engine_gap' | 'zero_visibility';
  weakestEngine: AiCitationEngine | null;
  weakestTop2Pct: number;
  weakestUrlCitedPct: number;
  strongestEngine: AiCitationEngine | null;
  strongestTop2Pct: number;
  citationPct: number;
  top2Pct: number;
  gapPct: number;
  engineGapPct: number;
  engineToLeaderGapPct: number;
  totalPrompts: number;
  totalAiExecs: number;
}

export interface AiCitationDashboardSummary {
  wave: string;
  measuredAt: Date | string;
  summary: {
    totalPrompts: number;
    aiTotalExec: number;
    aiTop1Exec: number;
    aiTop2Exec: number;
    aiMentionedExec: number;
    aiUrlCitedExec: number;
    consolidatedTop2Pct: number;
    brandMentionedPct: number;
    urlCitedPct: number;
    promptsWithProofCount: number;
    promptsInTop2Count: number;
    promptsWithUrlCitedCount: number;
    uniqueOwnCitedUrlsCount: number;
    mainDomainUrlCitedExec: number;
    blogUrlCitedExec: number;
    mainDomainUniqueUrlsCount: number;
    blogUniqueUrlsCount: number;
    topOwnCitedUrls: Array<{ url: string; count: number; engines: AiCitationEngine[] }>;
    serpTop2Pct: number;
    serpTop10Count: number;
  };
  perEngine: AiCitationEngineSummary[];
  bestProof?: AiCitationWeeklyProof | null;
  nextMove?: AiCitationNextMove | null;
}

export interface AiCitationAudit {
  brandId: string;
  brandName: string;
  language: string;
  country: string;
  wave: string;
  measuredAt: Date;
  ownDomains: string[];
  summary: AiCitationDashboardSummary['summary'];
  perEngine: AiCitationEngineSummary[];
  topCompetitors: Array<{ name: string; count: number }>;
  topCitedDomains: Array<{ domain: string; count: number }>;
  prompts: AiCitationPromptResult[];
  sourceDir?: string;
}

export interface BrandAuditConfig {
  brandId: string;
  brandName: string;
  aliases?: string[];
  domains?: string[];
  blogDomains?: string[];
  language?: string;
  country?: string;
  prompts: Array<{
    id: string;
    category: string;
    repeat?: number;
    prompt: string;
  }>;
}
