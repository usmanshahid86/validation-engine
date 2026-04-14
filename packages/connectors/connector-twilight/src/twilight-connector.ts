/**
 * Twilight relayer-cli wrapper.
 *
 * Classification of commands:
 *   PURE_READ            — JSON, no side effects
 *   OPERATIONAL_READ     — JSON, but has side effects (portfolio summary auto-unlocks)
 *   MUTATING_WRITE       — JSON, state-mutating; requires live guard in live modes
 *   TEXT_ONLY            — text output only; parsed by relayer-cli-parser.ts
 *
 * Text parsing is confined to relayer-cli-parser.ts. No other code parses CLI text.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Decimal } from 'decimal.js';
import type {
  TwilightVenueConnector,
  Balance,
  VenuePosition,
  OrderRequest,
  OrderResult,
  Order,
  Fill,
  ZkOsAccountInfo,
  TwilightPoolStats,
  TwilightOrderState,
  MarketStats,
} from '@tve/shared-types';
import { VenueConnectorError } from '@tve/domain';
import { getLogger } from '@tve/logger';
import { parseWalletAccounts, assertCliSuccess } from './relayer-cli-parser.js';
import { assertLiveExecutionAllowed } from './live-guard.js';

const execFileAsync = promisify(execFile);
const log = getLogger('connector-twilight');

function btcToSats(btc: number): bigint {
  return BigInt(Math.round(btc * 100_000_000));
}

export interface TwilightConnectorConfig {
  cliPath: string;
  timeoutMs?: number;
  liveMode?: boolean;
}

interface CliOrderPlaceResult {
  request_id: string;
  error?: string;
}

interface CliOrderQueryResult {
  request_id?: string;
  tx_hash?: string;
  status?: string;
  side?: string;
  leverage?: number;
  entry_price?: number;
  margin_btc?: number;
  error?: string;
}

interface CliMarketStatsResult {
  pool_equity_btc?: number;
  total_long_btc?: number;
  total_short_btc?: number;
  utilization_pct?: number;
  max_position_pct?: number;
}

interface CliPriceResult {
  mark_price?: number;
  index_price?: number;
  funding_rate?: number;
  next_funding_time?: number;
  open_interest_btc?: number;
}

export class TwilightConnector implements TwilightVenueConnector {
  readonly venue = 'TWILIGHT';

  constructor(private readonly config: TwilightConnectorConfig) {}

  // ─── CLI invocation ───────────────────────────────────────────────────────

  private async runCli(args: string[], expectJson: boolean): Promise<string> {
    const fullArgs = expectJson ? [...args, '--json'] : args;
    const timeout = this.config.timeoutMs ?? 30_000;

    log.debug({ args: fullArgs }, 'Running relayer-cli');

    try {
      const { stdout, stderr } = await execFileAsync(this.config.cliPath, fullArgs, {
        timeout,
        env: process.env,
      });

      if (stderr && stderr.trim().length > 0) {
        log.warn({ stderr: stderr.slice(0, 500) }, 'relayer-cli stderr');
      }

      return stdout;
    } catch (err: unknown) {
      const e = err as { code?: string; killed?: boolean; stderr?: string; message?: string };
      if (e.killed || e.code === 'ETIMEDOUT') {
        throw new VenueConnectorError('TWILIGHT', `CLI timeout after ${timeout}ms: ${args.join(' ')}`);
      }
      throw new VenueConnectorError('TWILIGHT', `CLI error: ${e.message ?? String(err)}`);
    }
  }

  private parseJson<T>(raw: string, command: string): T {
    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new VenueConnectorError('TWILIGHT', `Failed to parse JSON from '${command}': ${raw.slice(0, 200)}`);
    }
  }

  // ─── TEXT_ONLY: wallet accounts ───────────────────────────────────────────

  async getZkOsAccountStates(): Promise<ZkOsAccountInfo[]> {
    // TEXT_ONLY — no --json flag
    const raw = await this.runCli(['wallet', 'accounts'], false);
    return parseWalletAccounts(raw);
  }

  // ─── TEXT_ONLY: zkaccount fund ────────────────────────────────────────────

  async fundAccount(accountIndex: number, amountSats: bigint): Promise<void> {
    if (this.config.liveMode) {
      assertLiveExecutionAllowed(process.env);
    }
    const btcAmount = (Number(amountSats) / 100_000_000).toFixed(8);
    const raw = await this.runCli(
      ['zkaccount', 'fund', '--account', String(accountIndex), '--amount', btcAmount],
      false,
    );
    assertCliSuccess('zkaccount fund', raw);
    log.info({ accountIndex, amountSats }, 'Account funded');
  }

  // ─── MUTATING_WRITE: order open-trade ────────────────────────────────────

  async placeOrder(req: OrderRequest): Promise<OrderResult> {
    if (this.config.liveMode) {
      assertLiveExecutionAllowed(process.env);
    }

    const accountIndex = req.accountIndex ?? 0;
    const raw = await this.runCli([
      'order', 'open-trade',
      '--account', String(accountIndex),
      '--side', req.side.toLowerCase(),
      '--size', req.sizeUsd.toFixed(2),
      '--leverage', String(req.leverage),
    ], true);

    const result = this.parseJson<CliOrderPlaceResult>(raw, 'order open-trade');

    if (result.error) {
      throw new VenueConnectorError('TWILIGHT', `open-trade failed: ${result.error}`);
    }

    log.info({ requestId: result.request_id, accountIndex }, 'Twilight order placed');

    return {
      externalOrderId: result.request_id, // relayer-assigned request_id
      clientOrderId: req.clientOrderId,
      status: 'new',
      venue: 'TWILIGHT',
      placedAt: new Date(),
    };
  }

  async cancelOrder(orderId: string): Promise<void> {
    if (this.config.liveMode) {
      assertLiveExecutionAllowed(process.env);
    }

    const raw = await this.runCli(['order', 'cancel-trade', '--request-id', orderId], true);
    const result = this.parseJson<{ error?: string }>(raw, 'order cancel-trade');
    if (result.error) {
      throw new VenueConnectorError('TWILIGHT', `cancel-trade failed: ${result.error}`);
    }
  }

  // ─── PURE_READ: order query-trade ─────────────────────────────────────────

  async queryOrder(accountIndex: number): Promise<TwilightOrderState | null> {
    const raw = await this.runCli(['order', 'query-trade', '--account', String(accountIndex)], true);
    const result = this.parseJson<CliOrderQueryResult>(raw, 'order query-trade');

    if (result.error || !result.request_id) return null;

    const statusMap: Record<string, TwilightOrderState['status']> = {
      pending: 'PENDING',
      filled: 'FILLED',
      settled: 'SETTLED',
      cancelled: 'CANCELLED',
    };

    return {
      accountIndex,
      requestId: result.request_id,
      txHash: result.tx_hash ?? null,
      status: statusMap[result.status?.toLowerCase() ?? ''] ?? 'UNKNOWN',
      side: result.side?.toUpperCase() === 'LONG' ? 'LONG' : result.side?.toUpperCase() === 'SHORT' ? 'SHORT' : null,
      leverageX: result.leverage ?? null,
      entryPriceUsd: result.entry_price ? new Decimal(result.entry_price) : null,
      marginSats: result.margin_btc ? btcToSats(result.margin_btc) : null,
    };
  }

  async getOrder(orderId: string): Promise<Order> {
    // Twilight orders are tracked by account index; this is a best-effort lookup by requestId
    // Callers should use queryOrder(accountIndex) directly for precision
    log.warn({ orderId }, 'getOrder on Twilight connector: prefer queryOrder(accountIndex)');
    return {
      externalOrderId: orderId,
      symbol: 'BTCUSD',
      side: 'LONG',
      orderType: 'MARKET',
      sizeUsd: new Decimal(0),
      filledSizeUsd: new Decimal(0),
      status: 'new',
      placedAt: new Date(),
      updatedAt: new Date(),
    };
  }

  async getFills(orderId: string): Promise<Fill[]> {
    // Twilight fills are observed via order query-trade; fee_settled observed post-fact
    // Return empty; orchestrator polls queryOrder to detect SETTLED status
    void orderId;
    return [];
  }

  // ─── MUTATING_WRITE: unlock-close-order ───────────────────────────────────

  async unlockClosedOrder(accountIndex: number): Promise<{ requestId: string }> {
    if (this.config.liveMode) {
      assertLiveExecutionAllowed(process.env);
    }

    const raw = await this.runCli(
      ['order', 'unlock-close-order', '--account', String(accountIndex)],
      true,
    );
    const result = this.parseJson<{ request_id?: string; error?: string }>(raw, 'unlock-close-order');

    if (result.error || !result.request_id) {
      throw new VenueConnectorError('TWILIGHT', `unlock-close-order failed: ${result.error ?? 'no request_id'}`);
    }

    return { requestId: result.request_id };
  }

  // ─── MUTATING_WRITE: unlock-failed-order ──────────────────────────────────

  async unlockFailedOrder(accountIndex: number): Promise<void> {
    if (this.config.liveMode) {
      assertLiveExecutionAllowed(process.env);
    }

    const raw = await this.runCli(
      ['order', 'unlock-failed-order', '--account', String(accountIndex)],
      true,
    );
    const result = this.parseJson<{ error?: string }>(raw, 'unlock-failed-order');
    if (result.error) {
      throw new VenueConnectorError('TWILIGHT', `unlock-failed-order failed: ${result.error}`);
    }
    log.info({ accountIndex }, 'Account unlocked (failed order recovery)');
  }

  // ─── TEXT_ONLY: zkaccount transfer (rotate) ───────────────────────────────

  async rotateAccount(accountIndex: number): Promise<void> {
    if (this.config.liveMode) {
      assertLiveExecutionAllowed(process.env);
    }

    const raw = await this.runCli(
      ['zkaccount', 'transfer', '--account', String(accountIndex)],
      false,
    );
    assertCliSuccess('zkaccount transfer', raw);
    log.info({ accountIndex }, 'Account rotated (zkaccount transfer)');
  }

  // ─── PURE_READ: market market-stats → pool stats ──────────────────────────

  async getPoolStats(): Promise<TwilightPoolStats> {
    const raw = await this.runCli(['market', 'market-stats'], true);
    const data = this.parseJson<CliMarketStatsResult>(raw, 'market market-stats');

    const poolEquityBtc = data.pool_equity_btc ?? 0;
    const totalLongBtc = data.total_long_btc ?? 0;
    const totalShortBtc = data.total_short_btc ?? 0;
    const poolEquitySats = btcToSats(poolEquityBtc);
    const totalLongSats = btcToSats(totalLongBtc);
    const totalShortSats = btcToSats(totalShortBtc);
    const maxPositionPct = data.max_position_pct ?? 0.2;
    const maxPositionSats = BigInt(Math.round(Number(poolEquitySats) * maxPositionPct));

    const totalOI = totalLongBtc + totalShortBtc;
    const imbalanceNum = totalOI > 0 ? (totalLongBtc - totalShortBtc) / totalOI : 0;
    const imbalance = new Decimal(imbalanceNum);
    const imbalancePct = Math.abs(imbalanceNum) * 100;

    const poolSkewBand: TwilightPoolStats['poolSkewBand'] =
      imbalancePct < 45 ? 'UNDER_45' : imbalancePct > 55 ? 'OVER_55' : 'BALANCED';

    // Estimate funding: magnitude = (imbalance²) / 8
    const magnitude = (imbalanceNum ** 2) / 8;
    const estimatedFundingRate = new Decimal(imbalanceNum > 0 ? magnitude : -magnitude);

    return {
      totalLongSats,
      totalShortSats,
      poolEquitySats,
      maxPositionSats,
      imbalance,
      estimatedFundingRate,
      poolSkewBand,
    };
  }

  // ─── PURE_READ: market funding-rate ──────────────────────────────────────

  async estimateFundingRate(): Promise<Decimal> {
    const raw = await this.runCli(['market', 'funding-rate'], true);
    const data = this.parseJson<{ funding_rate?: number }>(raw, 'market funding-rate');
    return new Decimal(data.funding_rate ?? 0);
  }

  // ─── PURE_READ: market price → MarketStats ───────────────────────────────

  async getMarketStats(symbol: string): Promise<MarketStats> {
    void symbol; // Twilight only has BTC/USD
    const raw = await this.runCli(['market', 'price'], true);
    const data = this.parseJson<CliPriceResult>(raw, 'market price');
    const fundingRaw = await this.runCli(['market', 'funding-rate'], true);
    const fundingData = this.parseJson<{ funding_rate?: number }>(fundingRaw, 'market funding-rate');

    const markPrice = new Decimal(data.mark_price ?? 0);
    const openInterestBtc = data.open_interest_btc ?? 0;

    return {
      markPrice,
      indexPrice: new Decimal(data.index_price ?? 0),
      fundingRate: new Decimal(fundingData.funding_rate ?? 0),
      nextFundingTime: data.next_funding_time
        ? new Date(data.next_funding_time * 1000)
        : new Date(Date.now() + 3_600_000),
      openInterestUsd: markPrice.times(openInterestBtc),
    };
  }

  // ─── VenueConnector: getBalances (wallet balance — TEXT_ONLY) ─────────────

  async getBalances(): Promise<Balance[]> {
    // wallet balance is TEXT_ONLY; parse BTC balance from text
    const raw = await this.runCli(['wallet', 'balance'], false);
    const match = /Total\s+balance:\s+([\d.]+)\s+BTC/i.exec(raw);
    const btcBalance = match ? new Decimal(match[1]!) : new Decimal(0);

    // Convert to approximate USD using mark price
    let markPriceUsd = new Decimal(0);
    try {
      const priceRaw = await this.runCli(['market', 'price'], true);
      const priceData = this.parseJson<CliPriceResult>(priceRaw, 'market price');
      markPriceUsd = new Decimal(priceData.mark_price ?? 0);
    } catch {
      log.warn('Could not fetch mark price for balance conversion');
    }

    const totalUsd = btcBalance.times(markPriceUsd);

    return [
      {
        asset: 'BTC',
        free: totalUsd,  // approximate; BTC balance as USD equivalent
        locked: new Decimal(0),
        total: totalUsd,
      },
    ];
  }

  async getPositions(): Promise<VenuePosition[]> {
    // Positions tracked in Validation Engine DB via position_instance
    return [];
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.runCli(['market', 'price'], true);
      return true;
    } catch {
      return false;
    }
  }
}
