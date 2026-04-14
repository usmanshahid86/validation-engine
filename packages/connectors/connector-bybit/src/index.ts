import { Decimal } from 'decimal.js';
import { createHmac, randomUUID } from 'node:crypto';
import type {
  VenueConnector,
  Balance,
  VenuePosition,
  OrderRequest,
  OrderResult,
  Order,
  Fill,
  MarketStats,
} from '@tve/shared-types';
import { VenueConnectorError } from '@tve/domain';
import { getLogger } from '@tve/logger';

const log = getLogger('connector-bybit');

const REST_BASE = 'https://api.bybit.com';
const TESTNET_REST_BASE = 'https://api-testnet.bybit.com';

export interface BybitConnectorConfig {
  apiKey: string;
  apiSecret: string;
  testnet?: boolean;
  symbol?: string;
}

export class BybitConnector implements VenueConnector {
  readonly venue = 'BYBIT';

  private readonly baseUrl: string;
  private readonly wsBase: string;
  private readonly symbol: string;
  private fillCallbacks = new Map<string, (fill: Fill) => void>();
  private wsStarted = false;

  constructor(private readonly config: BybitConnectorConfig) {
    this.baseUrl = config.testnet ? TESTNET_REST_BASE : REST_BASE;
    this.wsBase = config.testnet ? 'wss://stream-testnet.bybit.com' : 'wss://stream.bybit.com';
    this.symbol = config.symbol ?? 'BTCUSD'; // inverse perpetual
  }

  /** Subscribe to Bybit private execution stream for real-time fill notifications. */
  async startUserDataStream(): Promise<void> {
    const expires = Date.now() + 10_000;
    const sig = createHmac('sha256', this.config.apiSecret)
      .update(`GET/realtime${expires}`)
      .digest('hex');

    const { default: WebSocket } = await import('ws');
    const ws = new WebSocket(`${this.wsBase}/realtime_private`);

    ws.on('open', () => {
      ws.send(JSON.stringify({
        op: 'auth',
        args: [this.config.apiKey, expires, sig],
      }));
      ws.send(JSON.stringify({ op: 'subscribe', args: ['execution'] }));
      log.info('Bybit private execution stream connected');
    });

    ws.on('message', (raw: Buffer) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          topic?: string;
          data?: Array<{
            exec_id: string;
            order_id: string;
            order_link_id: string;
            exec_price: string;
            exec_qty: number;
            exec_value: string;
            exec_fee: string;
            trade_time_ms: number;
            exec_type: string;
          }>;
        };

        if (msg.topic === 'execution' && msg.data) {
          for (const exec of msg.data) {
            if (exec.exec_type !== 'Trade') continue;
            const fill: Fill = {
              externalFillId: exec.exec_id,
              orderId: exec.order_id,
              sizeUsd: new Decimal(exec.exec_value),
              price: new Decimal(exec.exec_price),
              quantity: new Decimal(exec.exec_qty),
              fee: new Decimal(exec.exec_fee),
              feeAsset: 'BTC',
              filledAt: new Date(exec.trade_time_ms),
            };
            const cb = this.fillCallbacks.get(exec.order_link_id);
            if (cb) cb(fill);
          }
        }
      } catch (e) {
        log.warn({ err: e }, 'Bybit WS parse error');
      }
    });

    ws.on('error', (err) => log.warn({ err }, 'Bybit private stream error'));
    ws.on('close', () => {
      log.warn('Bybit private stream closed');
      // Reconnect after 5s
      setTimeout(() => {
        if (this.wsStarted) {
          this.startUserDataStream().catch((e) => log.warn({ err: e }, 'Bybit stream reconnect failed'));
        }
      }, 5_000);
    });
  }

  private sign(params: Record<string, string | number>): string {
    const sorted = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
    return createHmac('sha256', this.config.apiSecret).update(sorted).digest('hex');
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body: Record<string, string | number> = {},
  ): Promise<unknown> {
    const timestamp = Date.now();
    const params = { ...body, api_key: this.config.apiKey, timestamp };
    const sign = this.sign(params);

    let url = `${this.baseUrl}${path}`;
    const options: RequestInit = {
      method,
      headers: { 'Content-Type': 'application/json' },
    };

    if (method === 'GET') {
      const qs = new URLSearchParams({
        ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
        sign,
      }).toString();
      url = `${url}?${qs}`;
    } else {
      options.body = JSON.stringify({ ...params, sign });
    }

    const res = await fetch(url, options);
    if (!res.ok) {
      throw new VenueConnectorError('BYBIT', `HTTP ${res.status}: ${await res.text()}`);
    }

    const data = await res.json() as { ret_code: number; ret_msg: string; result: unknown };
    if (data.ret_code !== 0) {
      throw new VenueConnectorError('BYBIT', `API error ${data.ret_code}: ${data.ret_msg}`);
    }

    return data.result;
  }

  async getBalances(): Promise<Balance[]> {
    const result = await this.request('GET', '/v2/private/wallet/balance', { coin: 'BTC' }) as Record<string, {
      wallet_balance: number;
      available_balance: number;
    }>;

    return Object.entries(result).map(([asset, b]) => {
      const total = new Decimal(b.wallet_balance);
      const free = new Decimal(b.available_balance);
      return {
        asset,
        free,
        locked: total.minus(free),
        total,
      };
    });
  }

  async getPositions(): Promise<VenuePosition[]> {
    type BybitPosition = {
      symbol: string;
      side: string;
      size: number;
      entry_price: number;
      leverage: number;
      unrealised_pnl: number;
      liq_price: number;
      position_margin: number;
    };

    const result = await this.request('GET', '/v2/private/position/list', {
      symbol: this.symbol,
    }) as BybitPosition[] | { data: BybitPosition[] };

    const positions: BybitPosition[] = Array.isArray(result)
      ? result
      : (result as { data: BybitPosition[] }).data ?? [];

    return positions
      .filter((p) => p.size > 0)
      .map((p) => ({
        symbol: p.symbol,
        side: p.side === 'Buy' ? 'LONG' : 'SHORT',
        sizeUsd: new Decimal(p.size),
        entryPrice: new Decimal(p.entry_price),
        markPrice: new Decimal(p.entry_price), // fallback; real markPrice from stream
        unrealizedPnlUsd: new Decimal(p.unrealised_pnl),
        leverage: p.leverage,
        liquidationPrice: new Decimal(p.liq_price),
        marginUsed: new Decimal(p.position_margin),
      }));
  }

  async placeOrder(req: OrderRequest): Promise<OrderResult> {
    if (!this.wsStarted) {
      this.wsStarted = true;
      this.startUserDataStream().catch((err) =>
        log.warn({ err }, 'Bybit private stream failed to start — falling back to REST fill polling'),
      );
    }

    const orderLinkId = req.clientOrderId || `tve_${randomUUID().replace(/-/g, '').slice(0, 36)}`;

    log.info({ orderLinkId, side: req.side, sizeUsd: req.sizeUsd }, 'Placing Bybit order');

    const result = await this.request('POST', '/v2/private/order/create', {
      symbol: this.symbol,
      side: req.side === 'LONG' ? 'Buy' : 'Sell',
      order_type: req.orderType === 'LIMIT' ? 'Limit' : 'Market',
      qty: Math.round(req.sizeUsd.toNumber()), // inverse: qty in USD contracts
      order_link_id: orderLinkId,
      time_in_force: 'GoodTillCancel',
    }) as { order_id: string; order_link_id: string; order_status: string };

    return {
      externalOrderId: result.order_id,
      clientOrderId: result.order_link_id,
      status: result.order_status === 'Filled' ? 'filled' : 'new',
      venue: 'BYBIT',
      placedAt: new Date(),
    };
  }

  async cancelOrder(orderId: string): Promise<void> {
    await this.request('POST', '/v2/private/order/cancel', {
      symbol: this.symbol,
      order_id: orderId,
    });
  }

  async getOrder(orderId: string): Promise<Order> {
    const result = await this.request('GET', '/v2/private/order', {
      symbol: this.symbol,
      order_id: orderId,
    }) as {
      order_id: string;
      order_link_id: string;
      symbol: string;
      side: string;
      order_type: string;
      qty: number;
      cum_exec_qty: number;
      last_exec_price: string;
      order_status: string;
      created_time: string;
      updated_time: string;
    };

    const avgPrice = new Decimal(result.last_exec_price || 0);

    return {
      externalOrderId: result.order_id,
      clientOrderId: result.order_link_id,
      symbol: result.symbol,
      side: result.side === 'Buy' ? 'LONG' : 'SHORT',
      orderType: result.order_type === 'Limit' ? 'LIMIT' : 'MARKET',
      sizeUsd: new Decimal(result.qty),
      filledSizeUsd: new Decimal(result.cum_exec_qty),
      averagePrice: avgPrice,
      status: this.mapBybitStatus(result.order_status),
      placedAt: new Date(result.created_time),
      updatedAt: new Date(result.updated_time),
      filledAt: result.order_status === 'Filled' ? new Date(result.updated_time) : undefined,
    };
  }

  async getFills(orderId: string): Promise<Fill[]> {
    const result = await this.request('GET', '/v2/private/execution/list', {
      symbol: this.symbol,
      order_id: orderId,
    }) as {
      trade_list: Array<{
        exec_id: string;
        exec_price: string;
        exec_qty: number;
        exec_value: string;
        exec_fee: string;
        trade_time_ms: number;
      }>;
    };

    return (result.trade_list ?? []).map((t) => ({
      externalFillId: t.exec_id,
      orderId,
      sizeUsd: new Decimal(t.exec_value),
      price: new Decimal(t.exec_price),
      quantity: new Decimal(t.exec_qty),
      fee: new Decimal(t.exec_fee),
      feeAsset: 'BTC',
      filledAt: new Date(t.trade_time_ms),
    }));
  }

  async getMarketStats(symbol: string): Promise<MarketStats> {
    const sym = symbol || this.symbol;
    const [tickerData, fundingData] = await Promise.all([
      fetch(`${this.baseUrl}/v2/public/tickers?symbol=${sym}`)
        .then((r) => r.json()) as Promise<{
          result: Array<{
            symbol: string;
            mark_price: string;
            index_price: string;
            predicted_funding_rate: string;
            next_funding_time: string;
            open_interest: number;
          }>;
        }>,
      fetch(`${this.baseUrl}/v2/public/funding/prev-funding-rate?symbol=${sym}`)
        .then((r) => r.json()) as Promise<{ result: { funding_rate: string } }>,
    ]);

    const t = tickerData.result[0];
    if (!t) throw new VenueConnectorError('BYBIT', 'No ticker data');

    return {
      markPrice: new Decimal(t.mark_price),
      indexPrice: new Decimal(t.index_price),
      fundingRate: new Decimal(fundingData.result?.funding_rate ?? t.predicted_funding_rate ?? 0),
      nextFundingTime: t.next_funding_time ? new Date(t.next_funding_time) : new Date(Date.now() + 28_800_000),
      openInterestUsd: new Decimal(t.open_interest),
    };
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/v2/public/time`);
      return res.ok;
    } catch {
      return false;
    }
  }

  private mapBybitStatus(status: string): Order['status'] {
    switch (status) {
      case 'Filled': return 'filled';
      case 'Cancelled': return 'canceled';
      case 'Rejected': return 'rejected';
      case 'PartiallyFilled': return 'partially_filled';
      case 'New': return 'new';
      default: return 'open';
    }
  }

  onFill(clientOrderId: string, cb: (fill: Fill) => void): void {
    this.fillCallbacks.set(clientOrderId, cb);
  }

  offFill(clientOrderId: string): void {
    this.fillCallbacks.delete(clientOrderId);
  }
}
