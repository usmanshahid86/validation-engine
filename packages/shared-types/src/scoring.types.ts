// ─── AI Scoring ───────────────────────────────────────────────────────────────

export interface AiScoreComponents {
  /** 0.0–1.0: how relevant is this to Twilight validation */
  twilightRelevance: number;
  /** 0.0–1.0: can this be executed given current conditions */
  executability: number;
  /** 0.0–1.0: expected edge attractiveness */
  expectedAttractiveness: number;
  /** 0.0–1.0: scorer confidence in all above */
  confidence: number;
}

export interface AiParameterHints {
  leverageHint?: number;
  sizeFractionHint?: number;
  templatePreferences: string[];
  boundedParams: Record<string, number | string>;
}

export interface AiStructuredRationale {
  twilightRelevanceReason: string;
  executabilityReason: string;
  attractivenessReason: string;
  confidenceReason: string;
  riskFlags: string[];
}

export interface AiScoringResult {
  scores: AiScoreComponents;
  parameterHints: AiParameterHints;
  skipSuggestion: boolean;
  skipRationale?: string;
  structuredRationale: AiStructuredRationale;
  textRationale: string;
  scorerVersion: string;
  durationMs: number;
  scoredAt: Date;
}

export interface AiScoringInput {
  opportunityInstanceId: string;
  strategyFamilyKey: string;
  category: string;
  riskLevel: string;
  normalizedData: unknown;
  currentMode: string;
  portfolioState: {
    openPositionCount: number;
    dailyPnlPct: number;
    totalEquityUsd: string;
  };
}
