import { Decimal } from 'decimal.js';
import type { AiScoringResult } from '@tve/shared-types';

export interface AllocationInput {
  totalEquityUsd: Decimal;
  openPositionCount: number;
  maxConcurrentPositions: number;
  maxVenueExposureUsd: Decimal;
  aiScore: AiScoringResult;
  riskLevel: 'low' | 'medium' | 'high';
}

export interface AllocationResult {
  allocatedSizeUsd: Decimal;
  recommendedLeverage: number;
  sizingRationale: string;
}

// ─── Capital Allocator ────────────────────────────────────────────────────────

export class CapitalAllocator {
  allocate(input: AllocationInput): AllocationResult {
    // Base fraction from AI hint or default
    const baseFraction = new Decimal(
      input.aiScore.parameterHints.sizeFractionHint ?? 0.2,
    );

    // Scale down as positions fill up
    const utilizationFactor = new Decimal(1).minus(
      new Decimal(input.openPositionCount).div(input.maxConcurrentPositions).times(0.5),
    );

    // Scale by confidence
    const confidenceFactor = new Decimal(input.aiScore.scores.confidence);

    // Risk level multiplier
    const riskMultiplier = { low: 0.5, medium: 1.0, high: 1.5 }[input.riskLevel];

    const rawSize = input.totalEquityUsd
      .times(baseFraction)
      .times(utilizationFactor)
      .times(confidenceFactor)
      .times(riskMultiplier);

    // Cap at venue exposure limit
    const allocatedSizeUsd = Decimal.min(rawSize, input.maxVenueExposureUsd);

    const leverage = input.aiScore.parameterHints.leverageHint ?? 5;

    return {
      allocatedSizeUsd,
      recommendedLeverage: Math.min(leverage, 10),
      sizingRationale: `${baseFraction.toFixed(2)} base × ${utilizationFactor.toFixed(2)} util × ${confidenceFactor.toFixed(2)} conf × ${riskMultiplier} risk = ${allocatedSizeUsd.toFixed(2)} USD`,
    };
  }
}
