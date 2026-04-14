import { Decimal } from 'decimal.js';

// ─── Raw Strategy API Response Shapes ────────────────────────────────────────

export interface StrategyApiHealthResponse {
  status: string;
  timestamp?: string;
}

export interface StrategyApiMarketResponse {
  btcPrice: Decimal;
  twilightFundingRate: Decimal;
  binanceFundingRate: Decimal;
  bybitFundingRate: Decimal;
  twilightMarkPrice: Decimal;
  binanceFuturesPrice: Decimal;
  bybitFuturesPrice: Decimal;
  poolSkew: Decimal;
  /** Raw market payload preserved for audit */
  _raw: unknown;
}

export interface StrategyApiStrategy {
  id: string;
  name: string;
  category: string;
  risk: string;
  monthlyPnl: Decimal;
  annualizedReturn: Decimal;
  profitable: boolean;
  rank: number;
  twilightPosition: 'LONG' | 'SHORT';
  twilightSize: Decimal;
  twilightLeverage: number;
  binancePosition?: 'LONG' | 'SHORT';
  binanceSize?: Decimal;
  binanceLeverage?: number;
  bybitPosition?: 'LONG' | 'SHORT';
  bybitSize?: Decimal;
  bybitLeverage?: number;
  fundingRate?: Decimal;
  spread?: Decimal;
  description?: string;
  /** Raw strategy payload preserved for audit */
  _raw: unknown;
}

export interface StrategyApiRunRequest {
  twilightPosition: 'LONG' | 'SHORT';
  twilightSize: number;
  twilightLeverage: number;
  binancePosition?: 'LONG' | 'SHORT';
  binanceSize?: number;
  binanceLeverage?: number;
  bybitPosition?: 'LONG' | 'SHORT';
  bybitSize?: number;
  bybitLeverage?: number;
}

export interface StrategyApiRunResponse {
  monthlyPnl: Decimal;
  annualizedReturn: Decimal;
  fundingDifferential: Decimal;
  feeCost: Decimal;
  netValue: Decimal;
  /** Raw run payload preserved for audit */
  _raw: unknown;
}

export interface StrategyApiImpactRequest {
  side: 'LONG' | 'SHORT';
  size: number;
  leverage: number;
}

export interface StrategyApiImpactResponse {
  newPoolSkew: Decimal;
  fundingRateImpact: Decimal;
  liquidityImpact: Decimal;
  _raw: unknown;
}

export interface StrategyApiCategoryInfo {
  name: string;
  description?: string;
  riskLevel: string;
  strategyCount: number;
}

export interface StrategyApiPoolConfig {
  tvl: Decimal;
  longSize: Decimal;
  shortSize: Decimal;
  _raw: unknown;
}

export type StrategyApiListFilter = {
  category?: string;
  risk?: string;
  profitable?: boolean;
  minApy?: number;
  limit?: number;
};
