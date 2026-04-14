import { Decimal } from 'decimal.js';
import type { HedgeStatus } from '@tve/shared-types';

export interface RebalanceCheck {
  needsRebalance: boolean;
  driftPct: Decimal;
  reason?: string;
}

const REBALANCE_THRESHOLD_PCT = 0.05; // 5% drift triggers rebalance

export function checkRebalanceNeeded(hedgeStatus: HedgeStatus): RebalanceCheck {
  const driftPct = hedgeStatus.netDeltaRatio;

  if (driftPct.gt(REBALANCE_THRESHOLD_PCT)) {
    return {
      needsRebalance: true,
      driftPct,
      reason: `Net delta ratio ${driftPct.toFixed(4)} exceeds threshold ${REBALANCE_THRESHOLD_PCT}`,
    };
  }

  return { needsRebalance: false, driftPct };
}
