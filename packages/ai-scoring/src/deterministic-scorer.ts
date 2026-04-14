import type { AiScoringInput, AiScoringResult } from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('deterministic-scorer');

const SCORER_VERSION = 'deterministic-v1';
const MIN_SKIP_TWILIGHT_RELEVANCE = 0.3;
const MIN_SKIP_EXECUTABILITY = 0.3;

// ─── Deterministic Fallback Scorer ────────────────────────────────────────────
// Always available without external services.
// Uses rule-based heuristics derived from category + portfolio state.

export class DeterministicScorer {
  score(input: AiScoringInput): AiScoringResult {
    const start = Date.now();

    const twilightRelevance = this.scoreTwilightRelevance(input);
    const executability = this.scoreExecutability(input);
    const expectedAttractiveness = this.scoreAttractiveness(input);
    const confidence = this.scoreConfidence(input, twilightRelevance, executability);

    // Low-Twilight-relevance categories should be surfaced as likely skips
    // before the policy engine applies stricter mode/profile-specific checks.
    const skipSuggestion =
      twilightRelevance < MIN_SKIP_TWILIGHT_RELEVANCE ||
      executability < MIN_SKIP_EXECUTABILITY;

    const templatePreferences = this.suggestTemplates(input, twilightRelevance);

    const result: AiScoringResult = {
      scores: { twilightRelevance, executability, expectedAttractiveness, confidence },
      parameterHints: {
        leverageHint: this.suggestLeverage(input),
        sizeFractionHint: this.suggestSizeFraction(input),
        templatePreferences,
        boundedParams: {},
      },
      skipSuggestion,
      skipRationale: skipSuggestion
        ? `Low twilightRelevance (${twilightRelevance.toFixed(2)}) or executability (${executability.toFixed(2)})`
        : undefined,
      structuredRationale: {
        twilightRelevanceReason: this.explainTwilightRelevance(input, twilightRelevance),
        executabilityReason: this.explainExecutability(input, executability),
        attractivenessReason: `Category ${input.category} attractiveness based on portfolio state`,
        confidenceReason: `Deterministic scorer: confidence reflects rule completeness`,
        riskFlags: this.identifyRiskFlags(input),
      },
      textRationale: `Deterministic score for ${input.category} strategy in ${input.currentMode} mode`,
      scorerVersion: SCORER_VERSION,
      durationMs: Date.now() - start,
      scoredAt: new Date(),
    };

    log.debug(
      { opportunityInstanceId: input.opportunityInstanceId, scores: result.scores },
      'Deterministic score computed',
    );

    return result;
  }

  private scoreTwilightRelevance(input: AiScoringInput): number {
    // Categories where Twilight adds most value
    const highRelevance = ['FundingArb', 'DeltaNeutral', 'BybitInverse'];
    const medRelevance = ['FundingHarvest', 'DualArb', 'CapitalEfficient'];
    const lowRelevance = ['CexOnly', 'Conservative'];

    if (highRelevance.includes(input.category)) return 0.75;
    if (medRelevance.includes(input.category)) return 0.55;
    if (lowRelevance.includes(input.category)) return 0.25;
    return 0.5; // Directional
  }

  private scoreExecutability(input: AiScoringInput): number {
    const mode = input.currentMode;
    // In live modes, require healthy portfolio state
    if (mode === 'paused') return 0.0;
    if (mode === 'live_degraded_mode') return 0.3;

    const portfolioUtilization = input.portfolioState.openPositionCount / 5;
    if (portfolioUtilization > 0.9) return 0.2;
    if (portfolioUtilization > 0.7) return 0.5;
    return 0.8;
  }

  private scoreAttractiveness(input: AiScoringInput): number {
    if (input.portfolioState.dailyPnlPct < -0.03) return 0.2; // near daily loss cap
    if (input.portfolioState.dailyPnlPct < -0.01) return 0.5;
    return 0.65;
  }

  private scoreConfidence(
    _input: AiScoringInput,
    twilightRelevance: number,
    executability: number,
  ): number {
    // Deterministic scorer has moderate confidence baseline
    const base = 0.6;
    const variance = Math.abs(twilightRelevance - executability) * 0.2;
    return Math.max(0.3, base - variance);
  }

  private suggestTemplates(_input: AiScoringInput, twilightRelevance: number): string[] {
    if (twilightRelevance > 0.7) return ['twilight_first_hedge', 'external_first_hedge'];
    if (twilightRelevance > 0.4) return ['external_first_hedge', 'staged_hedgeable_scale_in'];
    return ['external_first_hedge'];
  }

  private suggestLeverage(input: AiScoringInput): number {
    const riskMap: Record<string, number> = {
      low: 2,
      medium: 5,
      high: 8,
    };
    return riskMap[input.riskLevel] ?? 5;
  }

  private suggestSizeFraction(input: AiScoringInput): number {
    const openCount = input.portfolioState.openPositionCount;
    if (openCount === 0) return 0.3;
    if (openCount < 3) return 0.2;
    return 0.1;
  }

  private explainTwilightRelevance(input: AiScoringInput, score: number): string {
    return `Category '${input.category}' maps to twilightRelevance=${score.toFixed(2)} via deterministic rule`;
  }

  private explainExecutability(input: AiScoringInput, score: number): string {
    return `Portfolio has ${input.portfolioState.openPositionCount} open positions in ${input.currentMode} → executability=${score.toFixed(2)}`;
  }

  private identifyRiskFlags(input: AiScoringInput): string[] {
    const flags: string[] = [];
    if (input.portfolioState.dailyPnlPct < -0.03) flags.push('NEAR_DAILY_LOSS_CAP');
    if (input.portfolioState.openPositionCount >= 5) flags.push('MAX_CONCURRENCY_APPROACHING');
    if (input.currentMode === 'live_degraded_mode') flags.push('DEGRADED_MODE');
    return flags;
  }
}
