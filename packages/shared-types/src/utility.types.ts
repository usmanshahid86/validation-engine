import { Decimal } from 'decimal.js';

// ─── Twilight Utility Label ───────────────────────────────────────────────────

export type TwilightUtilityLabel =
  | 'TWILIGHT_ESSENTIAL'
  | 'TWILIGHT_HELPFUL'
  | 'TWILIGHT_INCIDENTAL'
  | 'TWILIGHT_IRRELEVANT';

// ─── Utility Assessment ───────────────────────────────────────────────────────

export interface TwilightUtilityFactors {
  /** Twilight's funding rate was more favorable than CEX alternative */
  fundingRateFavorable: boolean;
  /** Twilight-specific pool skew provided entry/exit edge */
  poolSkewEdge: boolean;
  /** ZK privacy / compliance benefit was realized */
  zkPrivacyBenefit: boolean;
  /** Position could only be opened via Twilight (CEX capacity issue, etc.) */
  twilightOnlyCapacity: boolean;
  /** Twilight execution added execution quality vs CEX-only */
  executionQualityBetter: boolean;
  /** Estimated incremental value from Twilight leg vs counterfactual */
  incrementalValueUsd: Decimal;
  /** Incremental value as a percentage of total position notional */
  incrementalValuePct: Decimal;
}

export interface TwilightUtilityAssessment {
  positionInstanceId: string;
  label: TwilightUtilityLabel;
  factors: TwilightUtilityFactors;
  deterministicReason: string;
  counterfactualPnlUsd: Decimal;
  actualPnlUsd: Decimal;
  twilightIncrementalValueUsd: Decimal;
  assessedAt: Date;
}

// ─── Utility Summary ──────────────────────────────────────────────────────────

export interface TwilightUtilitySummary {
  totalPositions: number;
  labelCounts: Record<TwilightUtilityLabel, number>;
  labelPcts: Record<TwilightUtilityLabel, number>;
  totalIncrementalValueUsd: Decimal;
  avgIncrementalValueUsd: Decimal;
  periodStart: Date;
  periodEnd: Date;
}
