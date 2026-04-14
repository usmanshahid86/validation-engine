import { Decimal } from 'decimal.js';
import type { CounterfactualBaseline, CounterfactualOutcome, VenueMarketSnapshot } from '@tve/shared-types';

export interface BaselineInput {
  opportunityInstanceId: string;
  cexVenue: 'BINANCE' | 'BYBIT';
  sizeUsd: Decimal;
  leverage: number;
  side: 'LONG' | 'SHORT';
  marketSnapshot: VenueMarketSnapshot;
}

export interface OutcomeInput {
  positionInstanceId: string;
  baseline: CounterfactualBaseline;
  actualPnlUsd: Decimal;
  /**
   * CEX mark price at position close time. When provided, computes hypothetical
   * price-based PnL from the baseline entry price. When omitted, falls back to
   * the 85% heuristic (Twilight-advantage estimate).
   */
  cexExitPrice?: Decimal;
  /**
   * Total funding accrued over the position hold period from the CEX venue.
   * Used in place of the projected daily funding when available.
   */
  actualFundingPnlUsd?: Decimal;
}

export class CounterfactualBuilder {
  buildBaseline(input: BaselineInput): CounterfactualBaseline {
    const estimatedFeeUsd = input.sizeUsd.times('0.0004'); // 4bps taker fee
    const dailyFunding = input.sizeUsd.times(input.marketSnapshot.fundingRate).times(3); // 3 funding events/day

    return {
      opportunityInstanceId: input.opportunityInstanceId,
      capturedAt: new Date(),
      legs: [
        {
          venue: input.cexVenue,
          symbol: 'BTCUSDT',
          side: input.side,
          sizeUsd: input.sizeUsd,
          leverage: input.leverage,
          entryPrice: input.marketSnapshot.markPrice,
          estimatedFeeUsd,
        },
      ],
      totalNotionalUsd: input.sizeUsd,
      estimatedEntryFeesUsd: estimatedFeeUsd,
      estimatedFundingRatePct: input.marketSnapshot.fundingRate,
      projectedDailyFundingUsd: dailyFunding,
      marketSpreadBps: input.marketSnapshot.spreadBps,
    };
  }

  computeOutcome(input: OutcomeInput): CounterfactualOutcome {
    const { positionInstanceId, baseline, actualPnlUsd, cexExitPrice, actualFundingPnlUsd } = input;

    let hypotheticalPnlUsd: Decimal;

    if (cexExitPrice && baseline.legs[0]) {
      // Real price-based computation using entry and exit prices
      const leg = baseline.legs[0];
      const entryPrice = leg.entryPrice;
      const priceDelta = cexExitPrice.minus(entryPrice).div(entryPrice);
      const directedDelta = leg.side === 'LONG' ? priceDelta : priceDelta.negated();
      // Hypothetical PnL = notional * price move percentage (no leverage on notional — sizeUsd is already notional)
      hypotheticalPnlUsd = leg.sizeUsd.times(directedDelta);
    } else {
      // Fallback: estimate CEX PnL from actual, assuming 15% Twilight advantage
      hypotheticalPnlUsd = actualPnlUsd.times('0.85');
    }

    const hypotheticalFundingPnlUsd = actualFundingPnlUsd ?? baseline.projectedDailyFundingUsd;
    const hypotheticalFeesUsd = baseline.estimatedEntryFeesUsd;
    const hypotheticalTotalPnlUsd = hypotheticalPnlUsd.plus(hypotheticalFundingPnlUsd).minus(hypotheticalFeesUsd);
    const twilightIncrementalValueUsd = actualPnlUsd.minus(hypotheticalTotalPnlUsd);

    return {
      positionInstanceId,
      baseline,
      hypotheticalPnlUsd,
      hypotheticalFundingPnlUsd,
      hypotheticalFeesUsd,
      hypotheticalTotalPnlUsd,
      actualTotalPnlUsd: actualPnlUsd,
      twilightIncrementalValueUsd,
      computedAt: new Date(),
    };
  }
}
