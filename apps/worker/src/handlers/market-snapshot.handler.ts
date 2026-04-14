import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { MarketSnapshotService } from '@tve/market-snapshots';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, VenueConnector } from '@tve/shared-types';

const log = getLogger('handler.market-snapshot');

export function makeMarketSnapshotHandler(connectors: Map<string, VenueConnector>) {
  return async function handleMarketSnapshot(
    _job: PgBoss.Job<JobPayloadMap[typeof JobType.MARKET_SNAPSHOT]>,
    db: PrismaClient,
    _env: Env,
  ): Promise<void> {
    log.debug('Market snapshot tick');
    if (connectors.size === 0) {
      log.debug('No connectors registered — skipping market snapshot');
      return;
    }
    const svc = new MarketSnapshotService(db, connectors);
    await svc.captureAll();
  };
}

// Default export for backwards compatibility when no registry is available
export async function handleMarketSnapshot(
  _job: PgBoss.Job<JobPayloadMap[typeof JobType.MARKET_SNAPSHOT]>,
  _db: PrismaClient,
  _env: Env,
): Promise<void> {
  log.debug('Market snapshot tick (no connectors wired)');
}
