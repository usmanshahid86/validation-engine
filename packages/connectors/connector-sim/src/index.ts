import { Decimal } from 'decimal.js';
import { randomUUID } from 'node:crypto';
import type {
  VenueConnector,
  Balance,
  VenuePosition,
  OrderRequest,
  OrderResult,
  Order,
  Fill,
} from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('connector-sim');

// ─── In-Memory Order Store ────────────────────────────────────────────────────

interface SimOrder {
  id: string;
  clientOrderId: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: 'MARKET' | 'LIMIT';
  sizeUsd: Decimal;
  leverage: number;
  entryPrice: Decimal;
  status: 'new' | 'open' | 'filled' | 'canceled';
  fills: Fill[];
  placedAt: Date;
  updatedAt: Date;
  filledAt?: Date;
}

const SIM_FILL_DELAY_MS = 200;
const SIM_SLIPPAGE_BPS = 5; // 5bps simulated slippage

export class SimConnector implements VenueConnector {
  readonly venue = 'SIM';

  private readonly orders = new Map<string, SimOrder>();
  private totalEquityUsd = new Decimal(1_000_000);
  private markPrice = new Decimal(65_000); // BTC mark price

  async getBalances(): Promise<Balance[]> {
    const used = Array.from(this.orders.values())
      .filter((o) => o.status === 'open')
      .reduce((acc, o) => acc.plus(o.sizeUsd.div(o.leverage)), new Decimal(0));

    const free = this.totalEquityUsd.minus(used);
    return [
      {
        asset: 'USDT',
        free,
        locked: used,
        total: this.totalEquityUsd,
      },
    ];
  }

  async getPositions(): Promise<VenuePosition[]> {
    return Array.from(this.orders.values())
      .filter((o) => o.status === 'filled')
      .map((o) => ({
        symbol: o.symbol,
        side: o.side,
        sizeUsd: o.sizeUsd,
        entryPrice: o.entryPrice,
        markPrice: this.markPrice,
        unrealizedPnlUsd: new Decimal(0),
        leverage: o.leverage,
      }));
  }

  async placeOrder(req: OrderRequest): Promise<OrderResult> {
    const id = `sim_${randomUUID()}`;
    const slippage = this.markPrice.times(SIM_SLIPPAGE_BPS).div(10_000);
    const fillPrice = req.side === 'LONG'
      ? this.markPrice.plus(slippage)
      : this.markPrice.minus(slippage);

    const now = new Date();
    const order: SimOrder = {
      id,
      clientOrderId: req.clientOrderId,
      symbol: req.symbol,
      side: req.side,
      orderType: req.orderType,
      sizeUsd: req.sizeUsd,
      leverage: req.leverage,
      entryPrice: fillPrice,
      status: 'new',
      fills: [],
      placedAt: now,
      updatedAt: now,
    };

    this.orders.set(id, order);
    log.debug({ id, clientOrderId: req.clientOrderId }, 'SIM: placed order');

    // Simulate async fill
    setTimeout(() => {
      const o = this.orders.get(id);
      if (!o || o.status !== 'new') return;

      const fee = req.sizeUsd.times('0.0004'); // 4bps sim fee
      const fill: Fill = {
        externalFillId: `fill_${randomUUID()}`,
        orderId: id,
        sizeUsd: req.sizeUsd,
        price: fillPrice,
        quantity: req.sizeUsd.div(fillPrice),
        fee,
        feeAsset: 'USDT',
        filledAt: new Date(),
      };
      o.fills.push(fill);
      o.status = 'filled';
      o.filledAt = new Date();
      o.updatedAt = new Date();
      log.debug({ id }, 'SIM: order filled');
    }, SIM_FILL_DELAY_MS);

    return {
      externalOrderId: id,
      clientOrderId: req.clientOrderId,
      status: 'new',
      venue: 'SIM',
      placedAt: now,
    };
  }

  async cancelOrder(orderId: string): Promise<void> {
    const order = this.orders.get(orderId);
    if (order && (order.status === 'new' || order.status === 'open')) {
      order.status = 'canceled';
      order.updatedAt = new Date();
    }
  }

  async getOrder(orderId: string): Promise<Order> {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`SIM: order ${orderId} not found`);

    const statusMap: Record<SimOrder['status'], Order['status']> = {
      new: 'new',
      open: 'open',
      filled: 'filled',
      canceled: 'canceled',
    };

    return {
      externalOrderId: order.id,
      clientOrderId: order.clientOrderId,
      symbol: order.symbol,
      side: order.side,
      orderType: order.orderType,
      sizeUsd: order.sizeUsd,
      filledSizeUsd: order.status === 'filled' ? order.sizeUsd : new Decimal(0),
      averagePrice: order.entryPrice,
      status: statusMap[order.status],
      placedAt: order.placedAt,
      updatedAt: order.updatedAt,
      filledAt: order.filledAt,
    };
  }

  async getFills(orderId: string): Promise<Fill[]> {
    const order = this.orders.get(orderId);
    if (!order) return [];
    return order.fills;
  }

  async healthCheck(): Promise<boolean> {
    return true;
  }

  /** For testing: set current mark price */
  setMarkPrice(price: Decimal): void {
    this.markPrice = price;
  }

  /** For testing: reset all state */
  reset(): void {
    this.orders.clear();
    this.totalEquityUsd = new Decimal(1_000_000);
  }
}
