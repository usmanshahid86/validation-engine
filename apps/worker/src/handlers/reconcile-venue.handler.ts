import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, VenueConnector } from '@tve/shared-types';
import { ReconciliationService } from '@tve/reconciliation';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.reconcile-venue');

// Connector registry injected at startup
let _connectors: Map<string, VenueConnector> = new Map();
export function setConnectors(connectors: Map<string, VenueConnector>): void {
  _connectors = connectors;
}

export async function handleReconcileVenue(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.RECONCILE_VENUE]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { venue } = job.data;

  const service = new ReconciliationService(db, _connectors);
  const result = await service.reconcileVenue(venue);

  log.info({ venue, outcome: result.outcome, drifts: result.drifts.length, repairs: result.repairs.length }, 'Venue reconciliation complete');
}
