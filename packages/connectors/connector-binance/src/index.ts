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
  MarketStats,
} from '@tve/shared-types';
import { VenueConnectorError } from '@tve/domain';
import { getLogger } from '@tve/logger';

const log = getLogger('connector-binance');

// ─── Binance REST Base URLs ────────────────────────────────────────────────────

const REST_BASE = 'https://fapi.binance.com';
const TESTNET_REST_BASE = 'https://testnet.binancefuture.com';

// ─── Binance USDM Futures Connector ──────────────────────────────────────────

export interface BinanceConnectorConfig {
  apiKey: string;
  apiSecret: string;
  testnet?: boolean;
  symbol?: string;
}

export class BinanceConnector implements VenueConnector {
  readonly venue = 'BINANCE';

  private readonly baseUrl: string;
  private readonly symbol: string;
  private wsListenKey?: string;
  private wsPingInterval?: ReturnType<typeof setInterval>;
  private fillCallbacks = new Map<string, (fill: Fill) => void>();
  private wsStarted = false;

  constructor(private readonly config: BinanceConnectorConfig) {
    this.baseUrl = config.testnet ? TESTNET_REST_BASE : REST_BASE;
    this.symbol = config.symbol ?? 'BTCUSDT';
  }

  private async signedRequest(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    params: Record<string, string | number | boolean> = {},
  ): Promise<unknown> {
    const { createHmac } = await import('node:crypto');
    const timestamp = Date.now();
    const allParams = { ...params, timestamp, recvWindow: 5000 };
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(allParams)) {
      searchParams.append(key, String(value));
    }
    const query = searchParams.toString();
    const signature = createHmac('sha256', this.config.apiSecret)
      .update(query)
      .digest('hex');

    const url = `${this.baseUrl}${path}?${query}&signature=${signature}`;
    const res = await fetch(url, {
      method,
      headers: {
        'X-MBX-APIKEY': this.config.apiKey,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });

    if (!res.ok) {
      const body = await res.text();
      throw new VenueConnectorError('BINANCE', `HTTP ${res.status}: ${body}`);
    }

    return res.json();
  }

  async getBalances(): Promise<Balance[]> {
    const data = await this.signedRequest('GET', '/fapi/v2/balance') as Array<{
      asset: string;
      balance: string;
      availableBalance: string;
    }>;

    return data
      .filter((b) => new Decimal(b.balance).gt(0))
      .map((b) => {
        const total = new Decimal(b.balance);
        const free = new Decimal(b.availableBalance);
        return {
          asset: b.asset,
          free,
          locked: total.minus(free),
          total,
        };
      });
  }

  async getPositions(): Promise<VenuePosition[]> {
    const data = await this.signedRequest('GET', '/fapi/v2/positionRisk', {
      symbol: this.symbol,
    }) as Array<{
      symbol: string;
      positionAmt: string;
      entryPrice: string;
      markPrice: string;
      unRealizedProfit: string;
      leverage: string;
      liquidationPrice: string;
      isolatedMargin: string;
    }>;

    return data
      .filter((p) => !new Decimal(p.positionAmt).isZero())
      .map((p) => ({
        symbol: p.symbol,
        side: new Decimal(p.positionAmt).gt(0) ? 'LONG' : 'SHORT',
        sizeUsd: new Decimal(p.positionAmt).abs().times(p.markPrice),
        entryPrice: new Decimal(p.entryPrice),
        markPrice: new Decimal(p.markPrice),
        unrealizedPnlUsd: new Decimal(p.unRealizedProfit),
        leverage: parseInt(p.leverage, 10),
        liquidationPrice: new Decimal(p.liquidationPrice),
        marginUsed: new Decimal(p.isolatedMargin),
      }));
  }

  async placeOrder(req: OrderRequest): Promise<OrderResult> {
    // Lazily start the user-data WebSocket on first order placement so fill
    // notifications arrive in real-time rather than relying on REST polling.
    if (!this.wsStarted) {
      this.wsStarted = true;
      this.startUserDataStream().catch((err) =>
        log.warn({ err }, 'Binance user-data stream failed to start — falling back to REST fill polling'),
      );
    }

    const clientOrderId = req.clientOrderId || `tve_${randomUUID().replace(/-/g, '').slice(0, 32)}`;

    log.info({ clientOrderId, side: req.side, sizeUsd: req.sizeUsd }, 'Placing Binance order');

    const data = await this.signedRequest('POST', '/fapi/v1/order', {
      symbol: this.symbol,
      side: req.side === 'LONG' ? 'BUY' : 'SELL',
      type: req.orderType,
      quantity: req.sizeUsd.div(65000).toFixed(3), // approximate BTC qty
      newClientOrderId: clientOrderId,
      newOrderRespType: 'RESULT',
    }) as {
      orderId: number;
      clientOrderId: string;
      status: string;
    };

    return {
      externalOrderId: String(data.orderId),
      clientOrderId: data.clientOrderId,
      status: data.status === 'FILLED' ? 'filled' : 'new',
      venue: 'BINANCE',
      placedAt: new Date(),
    };
  }

  async cancelOrder(orderId: string): Promise<void> {
    await this.signedRequest('DELETE', '/fapi/v1/order', {
      symbol: this.symbol,
      orderId,
    });
  }

  async getOrder(orderId: string): Promise<Order> {
    const data = await this.signedRequest('GET', '/fapi/v1/order', {
      symbol: this.symbol,
      orderId,
    }) as {
      orderId: number;
      clientOrderId: string;
      symbol: string;
      side: string;
      type: string;
      origQty: string;
      executedQty: string;
      avgPrice: string;
      status: string;
      time: number;
      updateTime: number;
    };

    const avgPrice = new Decimal(data.avgPrice || 0);
    const origQty = new Decimal(data.origQty);

    return {
      externalOrderId: String(data.orderId),
      clientOrderId: data.clientOrderId,
      symbol: data.symbol,
      side: data.side === 'BUY' ? 'LONG' : 'SHORT',
      orderType: data.type === 'LIMIT' ? 'LIMIT' : 'MARKET',
      sizeUsd: origQty.times(avgPrice.gt(0) ? avgPrice : 65000),
      filledSizeUsd: new Decimal(data.executedQty).times(avgPrice.gt(0) ? avgPrice : 65000),
      averagePrice: avgPrice,
      status: this.mapBinanceStatus(data.status),
      placedAt: new Date(data.time),
      updatedAt: new Date(data.updateTime),
      filledAt: data.status === 'FILLED' ? new Date(data.updateTime) : undefined,
    };
  }

  async getFills(orderId: string): Promise<Fill[]> {
    const data = await this.signedRequest('GET', '/fapi/v1/userTrades', {
      symbol: this.symbol,
      orderId,
    }) as Array<{
      id: number;
      price: string;
      qty: string;
      quoteQty: string;
      commission: string;
      commissionAsset: string;
      time: number;
    }>;

    return data.map((t) => ({
      externalFillId: String(t.id),
      orderId,
      sizeUsd: new Decimal(t.quoteQty),
      price: new Decimal(t.price),
      quantity: new Decimal(t.qty),
      fee: new Decimal(t.commission),
      feeAsset: t.commissionAsset,
      filledAt: new Date(t.time),
    }));
  }

  async getMarketStats(symbol: string): Promise<MarketStats> {
    const [priceData, fundingData] = await Promise.all([
      fetch(`${this.baseUrl}/fapi/v1/premiumIndex?symbol=${symbol || this.symbol}`)
        .then((r) => r.json()) as Promise<{ markPrice: string; indexPrice: string; nextFundingTime: number; lastFundingRate: string }>,
      fetch(`${this.baseUrl}/fapi/v1/fundingRate?symbol=${symbol || this.symbol}&limit=1`)
        .then((r) => r.json()) as Promise<Array<{ fundingRate: string }>>,
    ]);

    const [tickerData] = await Promise.all([
      fetch(`${this.baseUrl}/fapi/v1/openInterest?symbol=${symbol || this.symbol}`)
        .then((r) => r.json()) as Promise<{ openInterest: string; time: number }>,
    ]);

    return {
      markPrice: new Decimal(priceData.markPrice),
      indexPrice: new Decimal(priceData.indexPrice),
      fundingRate: new Decimal(fundingData[0]?.fundingRate ?? priceData.lastFundingRate ?? 0),
      nextFundingTime: new Date(priceData.nextFundingTime),
      openInterestUsd: new Decimal(tickerData.openInterest).times(priceData.markPrice),
    };
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/fapi/v1/ping`);
      return res.ok;
    } catch {
      return false;
    }
  }

  private mapBinanceStatus(status: string): Order['status'] {
    switch (status) {
      case 'FILLED': return 'filled';
      case 'CANCELED': return 'canceled';
      case 'REJECTED': return 'rejected';
      case 'EXPIRED': return 'expired';
      case 'PARTIALLY_FILLED': return 'partially_filled';
      case 'NEW': return 'new';
      default: return 'open';
    }
  }

  /** Subscribe to user data stream for real-time fill notifications */
  async startUserDataStream(): Promise<void> {
    try {
      const res = await fetch(`${this.baseUrl}/fapi/v1/listenKey`, {
        method: 'POST',
        headers: { 'X-MBX-APIKEY': this.config.apiKey },
      });
      const data = await res.json() as { listenKey: string };
      this.wsListenKey = data.listenKey;

      const wsBase = this.config.testnet
        ? 'wss://stream.binancefuture.com'
        : 'wss://fstream.binance.com';

      const { default: WebSocket } = await import('ws');
      const ws = new WebSocket(`${wsBase}/ws/${this.wsListenKey}`);

      ws.on('message', (raw: Buffer) => {
        const msg = JSON.parse(raw.toString()) as {
          e: string;
          o?: { i: number; X: string; l: string; L: string; n: string; N: string; T: number; c: string };
        };
        if (msg.e === 'ORDER_TRADE_UPDATE' && msg.o?.X === 'FILLED' && msg.o) {
          const fill: Fill = {
            externalFillId: `bf_${msg.o.i}_${Date.now()}`,
            orderId: String(msg.o.i),
            sizeUsd: new Decimal(msg.o.l).times(msg.o.L),
            price: new Decimal(msg.o.L),
            quantity: new Decimal(msg.o.l),
            fee: new Decimal(msg.o.n),
            feeAsset: msg.o.N,
            filledAt: new Date(msg.o.T),
          };
          const cb = this.fillCallbacks.get(msg.o.c);
          if (cb) cb(fill);
        }
      });

      // Keep-alive ping every 30 minutes
      this.wsPingInterval = setInterval(async () => {
        try {
          await fetch(`${this.baseUrl}/fapi/v1/listenKey`, {
            method: 'PUT',
            headers: { 'X-MBX-APIKEY': this.config.apiKey },
          });
        } catch (err) {
          log.warn({ err }, 'Binance listenKey ping failed');
        }
      }, 30 * 60 * 1000);

      log.info('Binance user data stream started');
    } catch (err) {
      log.warn({ err }, 'Failed to start Binance user data stream — REST polling fallback active');
    }
  }

  onFill(clientOrderId: string, cb: (fill: Fill) => void): void {
    this.fillCallbacks.set(clientOrderId, cb);
  }

  offFill(clientOrderId: string): void {
    this.fillCallbacks.delete(clientOrderId);
  }

  async stopUserDataStream(): Promise<void> {
    if (this.wsPingInterval) clearInterval(this.wsPingInterval);
  }
}
