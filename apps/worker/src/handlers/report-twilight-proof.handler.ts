import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.report-twilight-proof');

export async function handleReportTwilightProof(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.REPORT_TWILIGHT_PROOF]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { windowDays } = job.data;
  const since = new Date(Date.now() - windowDays * 86_400_000);

  const assessments = await db.twilight_utility_assessment.findMany({
    where: { assessed_at: { gte: since } },
  });

  const labelCounts = assessments.reduce<Record<string, number>>((acc, a) => {
    acc[a.label] = (acc[a.label] ?? 0) + 1;
    return acc;
  }, {});

  const totalIncrementalValue = assessments.reduce(
    (acc, a) => acc + Number(a.twilight_incremental_value_usd),
    0,
  );

  log.info({
    windowDays,
    totalAssessments: assessments.length,
    labelCounts,
    totalIncrementalValueUsd: totalIncrementalValue.toFixed(2),
  }, 'Twilight proof report generated');
}
