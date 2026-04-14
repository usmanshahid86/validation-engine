import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { OpportunityRegistry } from '@tve/opportunity-registry';
import { StrategyNormalizer } from '@tve/strategy-normalization';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, StrategyApiStrategy } from '@tve/shared-types';

const log = getLogger('handler.strategy-material-change');

export async function handleStrategyMaterialChange(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.STRATEGY_MATERIAL_CHANGE]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { strategyFamilyId } = job.data;

  const family = await db.strategy_family.findUnique({
    where: { id: strategyFamilyId },
    include: {
      opportunity_instances: {
        where: { status: { notIn: ['stale', 'superseded', 'archived'] } },
        orderBy: { created_at: 'desc' },
        take: 1,
      },
    },
  });

  if (!family) {
    log.warn({ strategyFamilyId }, 'Strategy family not found');
    return;
  }

  const latest = family.opportunity_instances[0];
  if (!latest?.normalized_data) {
    log.debug({ strategyFamilyId }, 'No opportunity instance with normalized data — skipping material change check');
    return;
  }

  const normalizer = new StrategyNormalizer();
  const registry = new OpportunityRegistry(db);

  // Re-normalize from the raw API snapshot to get current values
  const rawApiPayload = latest.raw_api_payload as unknown as StrategyApiStrategy;
  const normalized = normalizer.normalize(rawApiPayload, 0, 0, 0);

  const { isMaterial, reasons } = await registry.isMaterialChange(strategyFamilyId, normalized);

  if (isMaterial) {
    log.info({ strategyFamilyId, opportunityInstanceId: latest.id, reasons }, 'Material change detected — enqueueing score');
    await enqueue(boss, JobType.OPPORTUNITY_SCORE, { opportunityInstanceId: latest.id });
  } else {
    log.debug({ strategyFamilyId }, 'No material change detected');
  }
}
