import { describe, it, expect } from 'vitest';
import { DeterministicScorer } from '../deterministic-scorer.js';
import type { AiScoringInput } from '@tve/shared-types';

const baseInput: AiScoringInput = {
  opportunityInstanceId: 'test-opp-1',
  strategyFamilyKey: 'funding-arb-001',
  category: 'FundingArb',
  riskLevel: 'medium',
  normalizedData: {},
  currentMode: 'shadow',
  portfolioState: {
    openPositionCount: 2,
    dailyPnlPct: 0,
    totalEquityUsd: '1000000',
  },
};

describe('DeterministicScorer', () => {
  const scorer = new DeterministicScorer();

  it('scores FundingArb with high twilightRelevance', () => {
    const result = scorer.score(baseInput);
    expect(result.scores.twilightRelevance).toBeGreaterThanOrEqual(0.7);
  });

  it('scorer_version is deterministic-v1', () => {
    const result = scorer.score(baseInput);
    expect(result.scorerVersion).toBe('deterministic-v1');
  });

  it('scores CexOnly with low twilightRelevance', () => {
    const result = scorer.score({ ...baseInput, category: 'CexOnly' });
    expect(result.scores.twilightRelevance).toBeLessThan(0.4);
  });

  it('returns skipSuggestion when relevance too low', () => {
    const result = scorer.score({ ...baseInput, category: 'CexOnly' });
    expect(result.skipSuggestion).toBe(true);
  });

  it('flags NEAR_DAILY_LOSS_CAP when close to loss cap', () => {
    const result = scorer.score({ ...baseInput, portfolioState: { ...baseInput.portfolioState, dailyPnlPct: -0.04 } });
    expect(result.structuredRationale.riskFlags).toContain('NEAR_DAILY_LOSS_CAP');
  });

  it('scores executability 0 in paused mode', () => {
    const result = scorer.score({ ...baseInput, currentMode: 'paused' });
    expect(result.scores.executability).toBe(0.0);
  });
});
