import { Decimal } from 'decimal.js';

// ─── Balance ──────────────────────────────────────────────────────────────────

export interface Balance {
  asset: string;
  /** USD equivalent equity */
  free: Decimal;
  locked: Decimal;
  total: Decimal;
}

// ─── Position ─────────────────────────────────────────────────────────────────

export interface VenuePosition {
  symbol: string;
  side: 'LONG' | 'SHORT';
  /** USD notional */
  sizeUsd: Decimal;
  entryPrice: Decimal;
  markPrice: Decimal;
  unrealizedPnlUsd: Decimal;
  leverage: number;
  liquidationPrice?: Decimal | null;
  marginUsed?: Decimal;
  externalId?: string;
}

// ─── Orders ───────────────────────────────────────────────────────────────────

export interface OrderRequest {
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  /** USD notional */
  sizeUsd: Decimal;
  leverage: number;
  limitPrice?: Decimal;
  /** Engine-generated UUID for idempotency (maps to clientOrderId on CEX, internal on Twilight) */
  clientOrderId: string;
  reduceOnly?: boolean;
  /** ZkOS account index — required for Twilight, ignored by CEX connectors */
  accountIndex?: number;
}

export interface OrderResult {
  /** Venue-assigned order ID (Binance orderId, Bybit order_id, Twilight request_id) */
  externalOrderId: string;
  clientOrderId: string;
  status: 'new' | 'partial' | 'filled' | 'rejected';
  venue: string;
  placedAt: Date;
}

export interface Order {
  externalOrderId: string;
  clientOrderId?: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  sizeUsd: Decimal;
  filledSizeUsd: Decimal;
  averagePrice?: Decimal;
  status: 'new' | 'open' | 'partial' | 'partially_filled' | 'filled' | 'canceled' | 'cancelled' | 'rejected' | 'expired';
  placedAt: Date;
  updatedAt: Date;
  filledAt?: Date;
}

export interface Fill {
  externalFillId: string;
  /** External order ID this fill belongs to */
  orderId: string;
  /** USD value of the fill */
  sizeUsd: Decimal;
  price: Decimal;
  /** Quantity in base asset */
  quantity?: Decimal;
  fee: Decimal;
  feeAsset: string;
  filledAt: Date;
}

// ─── Market Stats ─────────────────────────────────────────────────────────────

export interface MarketStats {
  markPrice: Decimal;
  indexPrice: Decimal;
  /** As a fraction e.g. 0.0001 = 0.01% */
  fundingRate: Decimal;
  nextFundingTime: Date;
  openInterestUsd: Decimal;
}

// ─── Base Connector Interface ─────────────────────────────────────────────────

export interface VenueConnector {
  readonly venue: string;
  getBalances(): Promise<Balance[]>;
  getPositions(): Promise<VenuePosition[]>;
  placeOrder(order: OrderRequest): Promise<OrderResult>;
  cancelOrder(orderId: string): Promise<void>;
  getOrder(orderId: string): Promise<Order>;
  getFills(orderId: string): Promise<Fill[]>;
  getMarketStats?(symbol: string): Promise<MarketStats>;
  healthCheck(): Promise<boolean>;
}

// ─── Twilight-Specific ────────────────────────────────────────────────────────

export interface ZkOsAccountInfo {
  index: number;
  /** Coin = idle, Memo = order active, State = on-chain init */
  state: 'Coin' | 'Memo' | 'State' | 'Unknown';
  /** Balance in satoshis */
  balanceSats: bigint;
  lockedSince?: Date;
}

export interface TwilightPoolStats {
  /** satoshis */
  totalLongSats: bigint;
  totalShortSats: bigint;
  poolEquitySats: bigint;
  /** 20% of pool equity in sats */
  maxPositionSats: bigint;
  /** (long - short) / (long + short), range -1 to +1 */
  imbalance: Decimal;
  /** Estimated next 1h funding rate */
  estimatedFundingRate: Decimal;
  poolSkewBand: 'UNDER_45' | 'BALANCED' | 'OVER_55';
}

export interface TwilightOrderState {
  accountIndex: number;
  /** relayer-assigned */
  requestId: string | null;
  txHash: string | null;
  status: 'PENDING' | 'FILLED' | 'SETTLED' | 'CANCELLED' | 'UNKNOWN';
  side: 'LONG' | 'SHORT' | null;
  leverageX: number | null;
  entryPriceUsd: Decimal | null;
  marginSats: bigint | null;
}

export interface TwilightVenueConnector extends VenueConnector {
  readonly venue: 'TWILIGHT';
  getZkOsAccountStates(): Promise<ZkOsAccountInfo[]>;
  fundAccount(accountIndex: number, amountSats: bigint): Promise<void>;
  unlockClosedOrder(accountIndex: number): Promise<{ requestId: string }>;
  unlockFailedOrder(accountIndex: number): Promise<void>;
  rotateAccount(accountIndex: number): Promise<void>;
  getPoolStats(): Promise<TwilightPoolStats>;
  estimateFundingRate(): Promise<Decimal>;
  /** Must be called before any retry — checks relayer authoritative state */
  queryOrder(accountIndex: number): Promise<TwilightOrderState | null>;
}
