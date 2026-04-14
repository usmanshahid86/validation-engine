import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { MarketSnapshotService } from '@tve/market-snapshots';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, VenueConnector } from '@tve/shared-types';

const log = getLogger('handler.balance-snapshot');

export function makeBalanceSnapshotHandler(connectors: Map<string, VenueConnector>) {
  return async function handleBalanceSnapshot(
    job: PgBoss.Job<JobPayloadMap[typeof JobType.BALANCE_SNAPSHOT]>,
    db: PrismaClient,
    _env: Env,
  ): Promise<void> {
    const { venues } = job.data;
    log.debug({ venues }, 'Balance snapshot tick');

    const svc = new MarketSnapshotService(db, connectors);

    for (const venue of venues) {
      const connector = connectors.get(venue);
      if (!connector) {
        log.warn({ venue }, 'No connector registered for venue — skipping balance snapshot');
        continue;
      }
      await svc.captureVenue(venue, connector);
    }
  };
}

// Default export for backwards compatibility when no registry is available
export async function handleBalanceSnapshot(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.BALANCE_SNAPSHOT]>,
  _db: PrismaClient,
  _env: Env,
): Promise<void> {
  log.debug({ venues: job.data.venues }, 'Balance snapshot tick (no connectors wired)');
}
