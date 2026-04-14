import { Decimal } from 'decimal.js';

// ─── Counterfactual Baseline ──────────────────────────────────────────────────

export interface CounterfactualLeg {
  venue: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  sizeUsd: Decimal;
  leverage: number;
  entryPrice: Decimal;
  estimatedFeeUsd: Decimal;
}

export interface CounterfactualBaseline {
  opportunityInstanceId: string;
  capturedAt: Date;
  legs: CounterfactualLeg[];
  totalNotionalUsd: Decimal;
  estimatedEntryFeesUsd: Decimal;
  estimatedFundingRatePct: Decimal;
  projectedDailyFundingUsd: Decimal;
  marketSpreadBps: Decimal;
}

// ─── Counterfactual Outcome ───────────────────────────────────────────────────

export interface CounterfactualOutcome {
  positionInstanceId: string;
  baseline: CounterfactualBaseline;
  hypotheticalPnlUsd: Decimal;
  hypotheticalFundingPnlUsd: Decimal;
  hypotheticalFeesUsd: Decimal;
  hypotheticalTotalPnlUsd: Decimal;
  actualTotalPnlUsd: Decimal;
  twilightIncrementalValueUsd: Decimal;
  computedAt: Date;
}
