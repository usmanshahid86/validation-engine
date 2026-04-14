import type { ThesisValidityChecklist } from '@tve/shared-types';
import { Decimal } from 'decimal.js';

// ─── Thesis Validity Check ────────────────────────────────────────────────────

export function isThesisValid(checklist: ThesisValidityChecklist): boolean {
  switch (checklist.category) {
    case 'FundingArb':
      return checklist.fundingRateDifferentialPositive &&
        checklist.spreadWithinBounds &&
        checklist.poolSkewFavorable &&
        checklist.netFundingAccrualPositive;
    case 'DeltaNeutral':
      return checklist.netDeltaWithinTolerance &&
        checklist.correlationHolding &&
        checklist.fundingCostAcceptable &&
        checklist.hedgeIntact;
    case 'BybitInverse':
      return checklist.bybitFundingFavorable &&
        checklist.btcMarginAdequate &&
        checklist.liquidationBufferSufficient &&
        checklist.inversePremiumWithinRange;
    case 'Directional':
      return checklist.directionalThesisValid &&
        checklist.stopLossNotBreached &&
        checklist.timeInTradeWithinLimit &&
        checklist.drawdownAcceptable;
    case 'Generic':
      return checklist.allValid;
  }
}

// ─── Checklist Builder Input ──────────────────────────────────────────────────

export interface ChecklistInput {
  category: string;
  /** Net delta / total notional */
  netDeltaRatio: Decimal;
  /** Twilight funding rate (current) */
  twilightFundingRate: Decimal;
  /** CEX funding rate (current) */
  cexFundingRate: Decimal;
  /** Current bid/ask spread in bps */
  spreadBps: Decimal;
  /** Max allowed spread bps (from policy) */
  maxSpreadBps: Decimal;
  /** Pool skew: fraction of long/total. Favorable = near 0.5 */
  poolSkewRatio: Decimal;
  /** Net funding accrued (positive = profitable) */
  netFundingAccruedUsd: Decimal;
  /** All hedge legs confirmed filled */
  hedgeIntact: boolean;
  /** Unrealized PnL as fraction of total notional */
  unrealizedPnlRatio: Decimal;
  /** Max drawdown allowed (from policy) */
  maxDrawdownRatio: Decimal;
  /** Position age in ms */
  positionAgeMs: number;
  /** Max hold duration in ms (0 = unlimited) */
  maxHoldMs: number;
  /** Current mark price */
  markPrice: Decimal;
  /** Stop-loss price (0 = no stop) */
  stopLossPrice: Decimal;
  /** Liquidation price (0 = unknown) */
  liquidationPrice: Decimal;
  /** Min liquidation buffer ratio (mark/liquidation - 1 must exceed this) */
  minLiquidationBufferRatio: Decimal;
}

/**
 * Build a ThesisValidityChecklist deterministically from live position state
 * and current market data. Called on every position monitor cycle.
 */
export function buildChecklist(input: ChecklistInput): ThesisValidityChecklist {
  const category = normalizeCategory(input.category);

  switch (category) {
    case 'FundingArb':
      return {
        category: 'FundingArb',
        fundingRateDifferentialPositive: input.twilightFundingRate.gt(input.cexFundingRate),
        spreadWithinBounds: input.spreadBps.lte(input.maxSpreadBps),
        poolSkewFavorable: input.poolSkewRatio.gte('0.35') && input.poolSkewRatio.lte('0.65'),
        netFundingAccrualPositive: input.netFundingAccruedUsd.gte(0),
      };

    case 'DeltaNeutral':
      return {
        category: 'DeltaNeutral',
        netDeltaWithinTolerance: input.netDeltaRatio.abs().lt('0.02'),
        correlationHolding: input.spreadBps.lte(input.maxSpreadBps.times(2)),
        fundingCostAcceptable: input.netFundingAccruedUsd.gt(input.unrealizedPnlRatio.times(-1)),
        hedgeIntact: input.hedgeIntact,
      };

    case 'BybitInverse': {
      const liquidationBuffer = input.liquidationPrice.gt(0)
        ? input.markPrice.div(input.liquidationPrice).minus(1)
        : new Decimal(1); // no liquidation price known = treat as safe
      return {
        category: 'BybitInverse',
        bybitFundingFavorable: input.cexFundingRate.gte(0),
        btcMarginAdequate: input.unrealizedPnlRatio.gt('-0.5'),
        liquidationBufferSufficient: liquidationBuffer.gt(input.minLiquidationBufferRatio),
        inversePremiumWithinRange: input.spreadBps.lte(input.maxSpreadBps.times(3)),
      };
    }

    case 'Directional': {
      const stopBreached = input.stopLossPrice.gt(0) && input.markPrice.lte(input.stopLossPrice);
      const timeExceeded = input.maxHoldMs > 0 && input.positionAgeMs > input.maxHoldMs;
      return {
        category: 'Directional',
        directionalThesisValid: input.unrealizedPnlRatio.gt('-0.1'),
        stopLossNotBreached: !stopBreached,
        timeInTradeWithinLimit: !timeExceeded,
        drawdownAcceptable: input.unrealizedPnlRatio.gt(input.maxDrawdownRatio.negated()),
      };
    }

    default:
      return {
        category: 'Generic',
        allValid: true,
        notes: [`Category '${input.category}' has no specific checklist rules`],
      };
  }
}

function normalizeCategory(category: string): string {
  const map: Record<string, string> = {
    'FundingArb': 'FundingArb',
    'Funding Arb': 'FundingArb',
    'DeltaNeutral': 'DeltaNeutral',
    'Delta-Neutral': 'DeltaNeutral',
    'BybitInverse': 'BybitInverse',
    'Bybit Inverse': 'BybitInverse',
    'Directional': 'Directional',
  };
  return map[category] ?? 'Generic';
}

// ─── Max Hold Duration ────────────────────────────────────────────────────────

export interface HoldDurationPolicy {
  maxHoldMsFundingArb: number;
  maxHoldMsDeltaNeutral: number;
  maxHoldMsBybitInverse: number;
  maxHoldMsDirectional: number;
  maxHoldMsDefault: number;
}

export function getMaxHoldMs(category: string, policy: HoldDurationPolicy): number {
  switch (normalizeCategory(category)) {
    case 'FundingArb': return policy.maxHoldMsFundingArb;
    case 'DeltaNeutral': return policy.maxHoldMsDeltaNeutral;
    case 'BybitInverse': return policy.maxHoldMsBybitInverse;
    case 'Directional': return policy.maxHoldMsDirectional;
    default: return policy.maxHoldMsDefault;
  }
}
