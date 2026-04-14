import { Decimal } from 'decimal.js';
import type { PrismaClient } from '@prisma/client';
import type { VenueConnector } from '@tve/shared-types';
import { getLogger } from '@tve/logger';

const log = getLogger('market-snapshots');

export class MarketSnapshotService {
  constructor(
    private readonly db: PrismaClient,
    private readonly connectors: Map<string, VenueConnector>,
  ) {}

  async captureAll(): Promise<void> {
    await Promise.allSettled(
      Array.from(this.connectors.entries()).map(([venue, connector]) =>
        this.captureVenue(venue, connector),
      ),
    );
  }

  async captureVenue(venue: string, connector: VenueConnector): Promise<void> {
    try {
      const balances = await connector.getBalances();
      const capturedAt = new Date();

      for (const balance of balances) {
        // Map generic Balance (free/locked/total) to DB balance_snapshot fields
        await this.db.balance_snapshot.create({
          data: {
            venue,
            total_equity_usd: balance.total,
            available_margin_usd: balance.free,
            used_margin_usd: balance.locked,
            unrealized_pnl_usd: new Decimal(0), // not available from generic Balance
            btc_balance_sats: null,
            captured_at: capturedAt,
          },
        });
      }

      log.debug({ venue, count: balances.length }, 'Balance snapshot captured');
    } catch (err) {
      log.warn({ err, venue }, 'Failed to capture balance snapshot');
    }
  }
}
