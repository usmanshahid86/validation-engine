import { describe, it, expect } from 'vitest';
import { PolicyEngine } from '../index.js';
import type { AiScoringResult } from '@tve/shared-types';

const mockAiScore: AiScoringResult = {
  scores: {
    twilightRelevance: 0.75,
    executability: 0.8,
    expectedAttractiveness: 0.65,
    confidence: 0.7,
  },
  parameterHints: {
    templatePreferences: ['external_first_hedge'],
    boundedParams: {},
    leverageHint: 5,
    sizeFractionHint: 0.2,
  },
  skipSuggestion: false,
  structuredRationale: {
    riskFlags: [],
    twilightRelevanceReason: '',
    executabilityReason: '',
    attractivenessReason: '',
    confidenceReason: '',
  },
  textRationale: '',
  scorerVersion: 'deterministic-v1',
  durationMs: 10,
  scoredAt: new Date(),
};

const defaultProfile = {
  minTwilightRelevanceScore: 0.4,
  minExecutabilityScore: 0.5,
  minConfidenceScore: 0.3,
  dailyLossCapPct: 0.05,
  maxConcurrentPositions: 5,
  maxLeverageAllowed: 10,
  maxPoolCapacityPct: 0.8,
  maxSignalAgeMs: 30000,
  maxParseFailureRatePct: 0.1,
  maxAmbiguityRatePct: 0.05,
  safeModeDisabledTemplates: ['twilight_first_hedge'],
  disabledTemplates: [],
  requireManualApproval: false,
};

describe('PolicyEngine', () => {
  const engine = new PolicyEngine(defaultProfile);

  it('approves when all conditions met', () => {
    const result = engine.evaluate({
      opportunityInstanceId: 'test-1',
      category: 'FundingArb',
      requestedLeverage: 5,
      signalAgeMs: 5000,
      aiScore: mockAiScore,
      currentMode: 'shadow',
      activePositionCount: 2,
      dailyPnlPct: 0,
      poolCapacityPct: 0.5,
    });
    expect(result.decision).toBe('approved');
    expect(result.reasonCodes).toContain('APPROVED');
  });

  it('rejects when mode is paused', () => {
    const result = engine.evaluate({
      opportunityInstanceId: 'test-2',
      category: 'FundingArb',
      requestedLeverage: 5,
      signalAgeMs: 5000,
      aiScore: mockAiScore,
      currentMode: 'paused',
      activePositionCount: 0,
      dailyPnlPct: 0,
      poolCapacityPct: 0.5,
    });
    expect(result.decision).toBe('rejected');
    expect(result.reasonCodes).toContain('RUNTIME_MODE_PAUSED');
  });

  it('rejects stale signals', () => {
    const result = engine.evaluate({
      opportunityInstanceId: 'test-3',
      category: 'FundingArb',
      requestedLeverage: 5,
      signalAgeMs: 60000, // older than 30s threshold
      aiScore: mockAiScore,
      currentMode: 'shadow',
      activePositionCount: 0,
      dailyPnlPct: 0,
      poolCapacityPct: 0.5,
    });
    expect(result.decision).toBe('rejected');
    expect(result.reasonCodes).toContain('STALE_SIGNAL');
  });

  it('rejects when concurrency limit hit', () => {
    const result = engine.evaluate({
      opportunityInstanceId: 'test-4',
      category: 'FundingArb',
      requestedLeverage: 5,
      signalAgeMs: 5000,
      aiScore: mockAiScore,
      currentMode: 'shadow',
      activePositionCount: 5, // at limit
      dailyPnlPct: 0,
      poolCapacityPct: 0.5,
    });
    expect(result.decision).toBe('rejected');
    expect(result.reasonCodes).toContain('CONCURRENCY_LIMIT');
  });

  it('rejects when daily loss cap exceeded', () => {
    const result = engine.evaluate({
      opportunityInstanceId: 'test-5',
      category: 'FundingArb',
      requestedLeverage: 5,
      signalAgeMs: 5000,
      aiScore: mockAiScore,
      currentMode: 'shadow',
      activePositionCount: 0,
      dailyPnlPct: -0.06, // over 5% cap
      poolCapacityPct: 0.5,
    });
    expect(result.decision).toBe('rejected');
    expect(result.reasonCodes).toContain('DAILY_LOSS_CAP');
  });
});
