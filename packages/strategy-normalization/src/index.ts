import { Decimal } from 'decimal.js';
import type { StrategyApiStrategy, NormalizedStrategy, NormalizedLeg } from '@tve/shared-types';

// ─── Normalizer ───────────────────────────────────────────────────────────────

export class StrategyNormalizer {
  normalize(
    strategy: StrategyApiStrategy,
    fundingRateTwilight: number,
    fundingRateCex: number,
    spreadBps: number,
  ): NormalizedStrategy {
    const legs = this.buildLegs(strategy);
    const totalNotionalUsd = legs.reduce(
      (acc, l) => acc.plus(l.usdNotional),
      new Decimal(0),
    );

    const fundingDiff = new Decimal(fundingRateTwilight).minus(fundingRateCex);
    const netExpectedFundingUsd = totalNotionalUsd
      .times(fundingDiff)
      .div(8760); // approximate hourly USD funding

    return {
      strategyFamilyKey: `${strategy.category.toLowerCase().replace(/\s+/g, '-')}-${strategy.id}`,
      name: strategy.name,
      category: strategy.category,
      riskLevel: strategy.risk ?? 'medium',
      legs,
      totalNotionalUsd,
      spreadBps: new Decimal(spreadBps),
      fundingRateTwilight: new Decimal(fundingRateTwilight),
      fundingRateCex: new Decimal(fundingRateCex),
      netExpectedFundingUsd,
      normalizedAt: new Date(),
    };
  }

  private buildLegs(strategy: StrategyApiStrategy): NormalizedLeg[] {
    const legs: NormalizedLeg[] = [];

    // Twilight leg
    if (strategy.twilightPosition && strategy.twilightSize) {
      legs.push({
        venue: 'TWILIGHT',
        symbol: 'BTCUSD',
        marketType: 'inverse_perpetual',
        side: (strategy.twilightPosition as 'LONG' | 'SHORT'),
        usdNotional: new Decimal(strategy.twilightSize),
        btcNotional: new Decimal(strategy.twilightSize).div(65000),
        leverage: strategy.twilightLeverage ?? 1,
        venueRole: 'twilight_leg',
        legIntent: 'entry',
        thesisContext: {
          category: this.mapCategory(strategy.category),
          expectedFundingRatePct: 0,
          isHedgeLeg: false,
          isTwilightLeg: true,
        },
      });
    }

    // Binance hedge leg
    if (strategy.binancePosition && strategy.binanceSize) {
      legs.push({
        venue: 'BINANCE',
        symbol: 'BTCUSDT',
        marketType: 'linear_perpetual',
        side: (strategy.binancePosition as 'LONG' | 'SHORT'),
        usdNotional: new Decimal(strategy.binanceSize),
        btcNotional: new Decimal(strategy.binanceSize).div(65000),
        leverage: strategy.binanceLeverage ?? 1,
        venueRole: 'hedge_leg',
        legIntent: 'hedge_maintenance',
        thesisContext: {
          category: this.mapCategory(strategy.category),
          expectedFundingRatePct: 0,
          isHedgeLeg: true,
          isTwilightLeg: false,
        },
      });
    }

    // Bybit inverse leg (used in BybitInverse and DualArb categories)
    if (strategy.bybitPosition && strategy.bybitSize) {
      legs.push({
        venue: 'BYBIT',
        symbol: 'BTCUSD',            // Bybit inverse perpetual symbol
        marketType: 'inverse_perpetual',
        side: (strategy.bybitPosition as 'LONG' | 'SHORT'),
        usdNotional: new Decimal(strategy.bybitSize),
        btcNotional: new Decimal(strategy.bybitSize).div(65000),
        leverage: strategy.bybitLeverage ?? 1,
        venueRole: legs.length === 0 ? 'primary_leg' : 'hedge_leg',
        legIntent: legs.length === 0 ? 'entry' : 'hedge_maintenance',
        thesisContext: {
          category: this.mapCategory(strategy.category),
          expectedFundingRatePct: 0,
          isHedgeLeg: legs.length > 0,
          isTwilightLeg: false,
        },
      });
    }

    return legs;
  }

  private mapCategory(category: string): NormalizedLeg['thesisContext']['category'] {
    const map: Record<string, NormalizedLeg['thesisContext']['category']> = {
      'FundingArb': 'FundingArb',
      'Funding Arb': 'FundingArb',
      'DeltaNeutral': 'DeltaNeutral',
      'Delta-Neutral': 'DeltaNeutral',
      'Bybit Inverse': 'BybitInverse',
      'BybitInverse': 'BybitInverse',
      'Directional': 'Directional',
    };
    return map[category] ?? 'Generic';
  }
}

export { type NormalizedStrategy, type NormalizedLeg };
