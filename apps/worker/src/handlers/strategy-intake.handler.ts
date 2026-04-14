import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { StrategyApiClient, IngestionService } from '@tve/strategy-intake';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.strategy-intake');

export async function handleStrategyIntakePoll(
  _job: PgBoss.Job<JobPayloadMap[typeof JobType.STRATEGY_INTAKE_POLL]>,
  db: PrismaClient,
  env: Env,
  boss: PgBoss,
): Promise<void> {
  const client = new StrategyApiClient({
    baseUrl: env.STRATEGY_API_BASE_URL,
    apiKey: env.STRATEGY_API_KEY,
  });

  const service = new IngestionService(db, client);
  const { ingested, updated } = await service.pollAndIngest();

  log.info({ ingested, updated }, 'Strategy intake complete');

  // Enqueue normalization for each active strategy family
  const families = await db.strategy_family.findMany({
    where: { is_active: true },
    select: { id: true, source_api_id: true },
  });

  for (const family of families) {
    await enqueue(boss, JobType.STRATEGY_NORMALIZE, {
      strategyFamilyId: family.id,
      sourceApiId: family.source_api_id,
    }, { singletonKey: family.id }); // Deduplicate concurrent enqueues for same family
  }

  log.debug({ count: families.length }, 'Enqueued normalization jobs');
}
