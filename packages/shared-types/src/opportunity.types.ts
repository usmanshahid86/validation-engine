import { Decimal } from 'decimal.js';

// ─── Venue Role & Leg Intent ───────────────────────────────────────────────────

export type VenueRole = 'twilight_leg' | 'hedge_leg' | 'primary_leg' | 'reference_market';
export type LegIntent = 'entry' | 'hedge_maintenance' | 'rebalance' | 'exit';
export type MarketType = 'inverse_perpetual' | 'linear_perpetual' | 'spot';

// ─── Thesis Context ───────────────────────────────────────────────────────────

export interface ThesisContext {
  category: string;
  expectedFundingRatePct: number;
  isHedgeLeg: boolean;
  isTwilightLeg: boolean;
  notes?: string;
}

// ─── Normalized Leg ───────────────────────────────────────────────────────────

export interface NormalizedLeg {
  venue: 'TWILIGHT' | 'BINANCE' | 'BYBIT';
  venueRole: VenueRole;
  marketType: MarketType;
  symbol: string;
  side: 'LONG' | 'SHORT';
  leverage: number;
  /** Cross-venue comparability — USD notional */
  usdNotional: Decimal;
  /** Twilight-native correctness — BTC notional */
  btcNotional: Decimal;
  legIntent: LegIntent;
  thesisContext: ThesisContext;
}

// ─── Normalized Strategy ──────────────────────────────────────────────────────

export interface NormalizedStrategy {
  strategyFamilyKey: string;
  name: string;
  category: string;
  riskLevel: string;
  legs: NormalizedLeg[];
  totalNotionalUsd: Decimal;
  /** Spread in basis points at normalization time */
  spreadBps: Decimal;
  fundingRateTwilight: Decimal;
  fundingRateCex: Decimal;
  /** Expected hourly funding PnL in USD */
  netExpectedFundingUsd: Decimal;
  normalizedAt: Date;
}

export interface MaterialChangeReason {
  field: 'monthlyPnl' | 'fundingRate' | 'spread' | 'rank' | 'poolSkewBand' | 'notional';
  previousValue: string;
  newValue: string;
  delta: string;
  threshold: string;
}
