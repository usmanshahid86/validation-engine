import type { PolicyResult, PolicyReasonCode, AiScoringResult, TwilightHealthMetrics } from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('policy-engine');

// ─── Policy Input ─────────────────────────────────────────────────────────────

export interface PolicyCheckInput {
  opportunityInstanceId: string;
  category: string;
  requestedLeverage: number;
  signalAgeMs: number;
  aiScore: AiScoringResult;
  currentMode: string;
  // Portfolio state
  activePositionCount: number;
  dailyPnlPct: number;
  poolCapacityPct: number;
  // Twilight execution health (optional — only for Twilight-leg strategies)
  twilightHealth?: TwilightHealthMetrics;
}

export interface PolicyProfile {
  minTwilightRelevanceScore: number;
  minExecutabilityScore: number;
  minConfidenceScore: number;
  dailyLossCapPct: number;
  maxConcurrentPositions: number;
  maxLeverageAllowed: number;
  maxPoolCapacityPct: number;
  maxSignalAgeMs: number;
  maxParseFailureRatePct: number;
  maxAmbiguityRatePct: number;
  safeModeDisabledTemplates: string[];
  disabledTemplates: string[];
  requireManualApproval: boolean;
}

// ─── Policy Engine ────────────────────────────────────────────────────────────

export class PolicyEngine {
  constructor(private readonly profile: PolicyProfile) {}

  evaluate(input: PolicyCheckInput): PolicyResult {
    const reasonCodes: PolicyReasonCode[] = [];

    // 1. Runtime mode check
    if (input.currentMode === 'paused') {
      reasonCodes.push('RUNTIME_MODE_PAUSED');
    }

    // 2. Signal staleness
    if (input.signalAgeMs > this.profile.maxSignalAgeMs) {
      reasonCodes.push('STALE_SIGNAL');
    }

    // 3. Concurrency limit
    if (input.activePositionCount >= this.profile.maxConcurrentPositions) {
      reasonCodes.push('CONCURRENCY_LIMIT');
    }

    // 4. Daily loss cap
    if (input.dailyPnlPct < -this.profile.dailyLossCapPct) {
      reasonCodes.push('DAILY_LOSS_CAP');
    }

    // 5. Leverage check
    if (input.requestedLeverage > this.profile.maxLeverageAllowed) {
      reasonCodes.push('LEVERAGE_EXCEEDED');
    }

    // 6. AI score thresholds
    if (input.aiScore.scores.twilightRelevance < this.profile.minTwilightRelevanceScore) {
      reasonCodes.push('SCORE_BELOW_THRESHOLD_RELEVANCE');
    }
    if (input.aiScore.scores.executability < this.profile.minExecutabilityScore) {
      reasonCodes.push('SCORE_BELOW_THRESHOLD_EXECUTABILITY');
    }
    if (input.aiScore.scores.confidence < this.profile.minConfidenceScore) {
      reasonCodes.push('SCORE_BELOW_THRESHOLD_CONFIDENCE');
    }

    // 7. Pool capacity
    if (input.poolCapacityPct > this.profile.maxPoolCapacityPct) {
      reasonCodes.push('POOL_CAPACITY_EXCEEDED');
    }

    // 8. Template availability
    if (input.aiScore.parameterHints.templatePreferences.length > 0) {
      const allDisabled = input.aiScore.parameterHints.templatePreferences.every(
        (t) => this.profile.disabledTemplates.includes(t),
      );
      if (allDisabled) reasonCodes.push('TEMPLATE_DISABLED');
    }

    // 9. Safe mode category restrictions — allowlist (not blocklist)
    // In safe mode only Conservative, DeltaNeutral, and FundingArb are permitted.
    if (input.currentMode === 'live_safe_mode') {
      const safeModeAllowedCategories = ['Conservative', 'DeltaNeutral', 'FundingArb'];
      if (!safeModeAllowedCategories.includes(input.category)) {
        reasonCodes.push('CATEGORY_NOT_ALLOWED_IN_SAFE_MODE');
      }
    }

    // 10. Twilight execution health
    if (input.twilightHealth) {
      const health = input.twilightHealth;
      if (
        health.parseFailureRatePct > this.profile.maxParseFailureRatePct * 100 ||
        health.submissionAmbiguityRatePct > this.profile.maxAmbiguityRatePct * 100
      ) {
        reasonCodes.push('TWILIGHT_EXECUTION_HEALTH_DEGRADED');
      }
    }

    const decision = reasonCodes.length === 0 ? 'approved' : 'rejected';
    if (decision === 'approved') reasonCodes.push('APPROVED');

    const result: PolicyResult = {
      decision,
      reasonCodes,
      metadata: {
        checkedAt: new Date(),
        staleThresholdMs: this.profile.maxSignalAgeMs,
        signalAgeMs: input.signalAgeMs,
        activePositionCount: input.activePositionCount,
        concurrencyLimit: this.profile.maxConcurrentPositions,
        dailyPnlPct: input.dailyPnlPct,
        dailyLossCap: this.profile.dailyLossCapPct,
        requestedLeverage: input.requestedLeverage,
        leverageCap: this.profile.maxLeverageAllowed,
        twilightRelevanceScore: input.aiScore.scores.twilightRelevance,
        minTwilightRelevance: this.profile.minTwilightRelevanceScore,
        executabilityScore: input.aiScore.scores.executability,
        minExecutability: this.profile.minExecutabilityScore,
        confidenceScore: input.aiScore.scores.confidence,
        minConfidence: this.profile.minConfidenceScore,
        poolCapacityPct: input.poolCapacityPct,
      },
    };

    if (decision === 'rejected' && input.currentMode !== 'live_normal_mode') {
      result.modeTransitionSuggestion = 'Consider moving to simulation mode for this category.';
    }

    log.debug({ opportunityInstanceId: input.opportunityInstanceId, decision, reasonCodes }, 'Policy check complete');

    return result;
  }
}

export type { PolicyResult };
