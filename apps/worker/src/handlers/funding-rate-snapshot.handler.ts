import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.funding-rate-snapshot');

export async function handleFundingRateSnapshot(
  _job: PgBoss.Job<JobPayloadMap[typeof JobType.FUNDING_RATE_SNAPSHOT]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  // Funding rates are captured as part of the market snapshot.
  // This job is a hook for connectors that provide dedicated funding rate feeds.
  const latest = await db.market_snapshot.findFirst({ orderBy: { captured_at: 'desc' } });

  if (!latest) {
    log.debug('No market snapshot available for funding rate snapshot');
    return;
  }

  log.debug({ capturedAt: latest.captured_at }, 'Funding rate snapshot tick — using latest market snapshot');
}
