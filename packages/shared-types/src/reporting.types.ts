import { Decimal } from 'decimal.js';
import type { TwilightUtilityLabel } from './utility.types.js';

// ─── Daily Report ─────────────────────────────────────────────────────────────

export interface DailyReportSummary {
  date: string;
  totalPositionsOpened: number;
  totalPositionsClosed: number;
  totalPnlUsd: Decimal;
  fundingPnlUsd: Decimal;
  executionPnlUsd: Decimal;
  feesUsd: Decimal;
  slippageUsd: Decimal;
  twilightIncrementalValueUsd: Decimal;
  utilityLabelBreakdown: Record<TwilightUtilityLabel, number>;
  opportunitiesDetected: number;
  opportunitiesApproved: number;
  opportunitiesRejected: number;
  policyRejectionReasonCounts: Record<string, number>;
}

// ─── Experiment Report ────────────────────────────────────────────────────────

export interface ExperimentCohortResult {
  experimentCohortId: string;
  name: string;
  hypothesis: string;
  startDate: Date;
  endDate?: Date;
  positionCount: number;
  totalPnlUsd: Decimal;
  twilightIncrementalValueUsd: Decimal;
  avgTwilightRelevanceScore: number;
  avgExecutabilityScore: number;
  conclusion?: string;
}

// ─── Twilight Proof Report ────────────────────────────────────────────────────

export interface TwilightProofReport {
  windowDays: number;
  generatedAt: Date;
  totalPositions: number;
  twilightEssentialCount: number;
  twilightHelpfulCount: number;
  twilightIncidentalCount: number;
  twilightIrrelevantCount: number;
  totalIncrementalValueUsd: Decimal;
  avgFundingRateDifferential: Decimal;
  bestCase: {
    positionInstanceId: string;
    incrementalValueUsd: Decimal;
    label: TwilightUtilityLabel;
  } | null;
  worstCase: {
    positionInstanceId: string;
    incrementalValueUsd: Decimal;
    label: TwilightUtilityLabel;
  } | null;
}
