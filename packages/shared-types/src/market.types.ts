import { Decimal } from 'decimal.js';

// ─── Market Snapshot ──────────────────────────────────────────────────────────

export interface VenueMarketSnapshot {
  venue: string;
  symbol: string;
  capturedAt: Date;
  markPrice: Decimal;
  indexPrice: Decimal;
  lastPrice: Decimal;
  bidPrice: Decimal;
  askPrice: Decimal;
  spread: Decimal;
  spreadBps: Decimal;
  fundingRate: Decimal;
  nextFundingTime?: Date;
  openInterestUsd?: Decimal;
  volume24hUsd?: Decimal;
}

export interface MultiVenueMarketSnapshot {
  capturedAt: Date;
  venues: VenueMarketSnapshot[];
}

// ─── Funding Rate ─────────────────────────────────────────────────────────────

export interface FundingRateReading {
  venue: string;
  symbol: string;
  rate: Decimal;
  annualizedRate: Decimal;
  capturedAt: Date;
  nextFundingTime?: Date;
}

export interface FundingRateDifferential {
  twilightRate: Decimal;
  cexRate: Decimal;
  differential: Decimal;
  differentialBps: Decimal;
  favorableForFundingArb: boolean;
}

// ─── Orderbook ────────────────────────────────────────────────────────────────

export interface OrderbookLevel {
  price: Decimal;
  size: Decimal;
}

export interface Orderbook {
  venue: string;
  symbol: string;
  capturedAt: Date;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  midPrice: Decimal;
}

// ─── Balance Snapshot ─────────────────────────────────────────────────────────

export interface VenueBalanceSnapshot {
  venue: string;
  capturedAt: Date;
  totalEquityUsd: Decimal;
  availableMarginUsd: Decimal;
  usedMarginUsd: Decimal;
  unrealizedPnlUsd: Decimal;
  btcBalanceSats?: bigint;
}
