import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { StrategyNormalizer } from '@tve/strategy-normalization';
import { OpportunityRegistry } from '@tve/opportunity-registry';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap, StrategyApiStrategy } from '@tve/shared-types';

const log = getLogger('handler.strategy-normalize');

export async function handleStrategyNormalize(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.STRATEGY_NORMALIZE]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { strategyFamilyId } = job.data;

  const family = await db.strategy_family.findUnique({ where: { id: strategyFamilyId } });
  if (!family) {
    log.warn({ strategyFamilyId }, 'Strategy family not found');
    return;
  }

  const normalizer = new StrategyNormalizer();
  const registry = new OpportunityRegistry(db);

  // Use live funding rates in production; approximate here
  const normalized = normalizer.normalize(
    family.raw_definition as unknown as StrategyApiStrategy,
    0.0001, // twilight funding rate (fetched from connector in real flow)
    0.00008, // cex funding rate
    5, // spread bps
  );

  const { isMaterial, reasons } = await registry.isMaterialChange(strategyFamilyId, normalized);

  if (!isMaterial) {
    log.debug({ strategyFamilyId, reasons }, 'No material change — skipping');
    return;
  }

  const opp = await registry.registerOpportunity(
    strategyFamilyId,
    family.raw_definition,
    normalized,
    new Date(),
  );

  log.info({ strategyFamilyId, opportunityId: opp.id, reasons }, 'Material change registered');

  // Advance pipeline: enqueue scoring
  await enqueue(boss, JobType.OPPORTUNITY_SCORE, {
    opportunityInstanceId: opp.id,
  });
}
