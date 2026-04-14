import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, VenueConnector } from '@tve/shared-types';

const log = getLogger('handler.reconcile');

// Connector registry injected at worker startup via registerAllHandlers → setConnectors
let _connectors: Map<string, VenueConnector> = new Map();

export function setReconcileConnectors(connectors: Map<string, VenueConnector>): void {
  _connectors = connectors;
}

export async function handleReconcileAllVenues(
  _job: PgBoss.Job<JobPayloadMap[typeof JobType.RECONCILE_ALL_VENUES]>,
  _db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const venues = Array.from(_connectors.keys()).filter((v) => v !== 'SIM');

  if (venues.length === 0) {
    log.debug('No real venue connectors registered — skipping reconciliation');
    return;
  }

  log.info({ venues }, 'Enqueuing per-venue reconciliation');

  // Fan out — each venue runs independently so a slow connector doesn't block others.
  // Results are recorded by handleReconcileVenue in reconciliation_run rows.
  await Promise.all(
    venues.map((venue) => enqueue(boss, JobType.RECONCILE_VENUE, { venue })),
  );
}
