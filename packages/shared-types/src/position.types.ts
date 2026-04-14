import { Decimal } from 'decimal.js';

// ─── Thesis Validity Checklist ────────────────────────────────────────────────

export interface FundingArbChecklist {
  fundingRateDifferentialPositive: boolean;
  spreadWithinBounds: boolean;
  poolSkewFavorable: boolean;
  netFundingAccrualPositive: boolean;
}

export interface DeltaNeutralChecklist {
  netDeltaWithinTolerance: boolean;
  correlationHolding: boolean;
  fundingCostAcceptable: boolean;
  hedgeIntact: boolean;
}

export interface BybitInverseChecklist {
  bybitFundingFavorable: boolean;
  btcMarginAdequate: boolean;
  liquidationBufferSufficient: boolean;
  inversePremiumWithinRange: boolean;
}

export interface DirectionalChecklist {
  directionalThesisValid: boolean;
  stopLossNotBreached: boolean;
  timeInTradeWithinLimit: boolean;
  drawdownAcceptable: boolean;
}

export type ThesisValidityChecklist =
  | ({ category: 'FundingArb' } & FundingArbChecklist)
  | ({ category: 'DeltaNeutral' } & DeltaNeutralChecklist)
  | ({ category: 'BybitInverse' } & BybitInverseChecklist)
  | ({ category: 'Directional' } & DirectionalChecklist)
  | { category: 'Generic'; allValid: boolean; notes: string[] };

// ─── Hedge Status ─────────────────────────────────────────────────────────────

export interface HedgeStatus {
  /** |netDelta| / totalNotional */
  netDeltaRatio: Decimal;
  /** < 0.02 = fully hedged */
  isHedgeReady: boolean;
  totalNotionalUsd: Decimal;
  netDeltaUsd: Decimal;
  allLegsFilledAndActive: boolean;
  noAmbiguousSubmissions: boolean;
}

// ─── PnL Components ───────────────────────────────────────────────────────────

export interface PnlComponents {
  executionPnlUsd: Decimal;
  fundingPnlUsd: Decimal;
  basisSpreadCaptureUsd: Decimal;
  feesUsd: Decimal;
  slippageUsd: Decimal;
  totalRealizedPnlUsd: Decimal;
  totalUnrealizedPnlUsd: Decimal;
}
