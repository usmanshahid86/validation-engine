import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { OpportunityRegistry } from '@tve/opportunity-registry';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.opportunity-staleness');

const DEFAULT_MAX_SIGNAL_AGE_MS = 60_000;

export async function handleOpportunityStaleness(
  _job: PgBoss.Job<JobPayloadMap[typeof JobType.OPPORTUNITY_STALENESS_SCAN]>,
  db: PrismaClient,
  _env: Env,
): Promise<void> {
  // Read max signal age from active policy profile
  const profile = await db.policy_profile.findFirst({ where: { is_active: true } });
  const maxSignalAgeMs = profile?.max_signal_age_ms ?? DEFAULT_MAX_SIGNAL_AGE_MS;

  const registry = new OpportunityRegistry(db);
  const count = await registry.markStaleOpportunities(maxSignalAgeMs);
  log.info({ count, maxSignalAgeMs }, 'Staleness scan complete');
}
