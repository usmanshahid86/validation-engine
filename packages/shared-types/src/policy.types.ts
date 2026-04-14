// ─── Policy ───────────────────────────────────────────────────────────────────

export type PolicyDecision = 'approved' | 'rejected';

export interface PolicyResult {
  decision: PolicyDecision;
  reasonCodes: PolicyReasonCode[];
  metadata: PolicyResultMetadata;
  modeTransitionSuggestion?: string;
}

export type PolicyReasonCode =
  | 'STALE_SIGNAL'
  | 'RUNTIME_MODE_PAUSED'
  | 'CONCURRENCY_LIMIT'
  | 'DAILY_LOSS_CAP'
  | 'LEVERAGE_EXCEEDED'
  | 'SCORE_BELOW_THRESHOLD_RELEVANCE'
  | 'SCORE_BELOW_THRESHOLD_EXECUTABILITY'
  | 'SCORE_BELOW_THRESHOLD_CONFIDENCE'
  | 'TEMPLATE_DISABLED'
  | 'POOL_CAPACITY_EXCEEDED'
  | 'VENUE_CAP_EXCEEDED'
  | 'CATEGORY_CAP_EXCEEDED'
  | 'NET_BTC_EXPOSURE_EXCEEDED'
  | 'TWILIGHT_EXECUTION_HEALTH_DEGRADED'
  | 'CATEGORY_NOT_ALLOWED_IN_SAFE_MODE'
  | 'APPROVED';

export interface PolicyResultMetadata {
  checkedAt: Date;
  staleThresholdMs: number;
  signalAgeMs: number;
  activePositionCount: number;
  concurrencyLimit: number;
  dailyPnlPct: number;
  dailyLossCap: number;
  requestedLeverage: number;
  leverageCap: number;
  twilightRelevanceScore: number;
  minTwilightRelevance: number;
  executabilityScore: number;
  minExecutability: number;
  confidenceScore: number;
  minConfidence: number;
  poolCapacityPct: number;
}
