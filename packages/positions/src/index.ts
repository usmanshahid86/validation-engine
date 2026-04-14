import { Decimal } from 'decimal.js';
import type { HedgeStatus } from '@tve/shared-types';
import { HEDGE_READY_NET_DELTA_RATIO } from '@tve/config';

export interface LegState {
  venue: string;
  sizeUsd: Decimal;
  side: 'LONG' | 'SHORT';
  fillConfirmed: boolean;
  isHedgeLeg: boolean;
  isAmbiguous: boolean;
}

// ─── Hedge Status Calculator ──────────────────────────────────────────────────

export function calculateHedgeStatus(legs: LegState[]): HedgeStatus {
  if (legs.length === 0) {
    return {
      netDeltaRatio: new Decimal(0),
      isHedgeReady: false,
      totalNotionalUsd: new Decimal(0),
      netDeltaUsd: new Decimal(0),
      allLegsFilledAndActive: false,
      noAmbiguousSubmissions: true,
    };
  }

  const totalNotionalUsd = legs.reduce((acc, l) => acc.plus(l.sizeUsd), new Decimal(0));

  let netDeltaUsd = new Decimal(0);
  for (const leg of legs) {
    if (leg.side === 'LONG') {
      netDeltaUsd = netDeltaUsd.plus(leg.sizeUsd);
    } else {
      netDeltaUsd = netDeltaUsd.minus(leg.sizeUsd);
    }
  }

  const netDeltaRatio = totalNotionalUsd.gt(0)
    ? netDeltaUsd.abs().div(totalNotionalUsd)
    : new Decimal(0);

  const allLegsFilledAndActive = legs.every((l) => l.fillConfirmed);
  const noAmbiguousSubmissions = !legs.some((l) => l.isAmbiguous);

  const isHedgeReady =
    allLegsFilledAndActive &&
    noAmbiguousSubmissions &&
    netDeltaRatio.lte(HEDGE_READY_NET_DELTA_RATIO) &&
    legs.some((l) => !l.isHedgeLeg && l.fillConfirmed) && // at least one primary leg filled
    legs.some((l) => l.isHedgeLeg && l.fillConfirmed);    // at least one hedge leg filled

  return {
    netDeltaRatio,
    isHedgeReady,
    totalNotionalUsd,
    netDeltaUsd,
    allLegsFilledAndActive,
    noAmbiguousSubmissions,
  };
}

export { HEDGE_READY_NET_DELTA_RATIO };
