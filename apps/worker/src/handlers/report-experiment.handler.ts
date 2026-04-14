import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.report-experiment');

export async function handleReportExperiment(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.REPORT_EXPERIMENT]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { experimentCohortId } = job.data;

  const cohort = await db.experiment_cohort.findUnique({
    where: { id: experimentCohortId },
    include: {
      opportunity_instances: {
        include: {
          ai_score_snapshot: true,
          policy_result: true,
        },
      },
    },
  });

  if (!cohort) return;

  const totalOpportunities = cohort.opportunity_instances.length;
  const approved = cohort.opportunity_instances.filter((o) => o.policy_result?.decision === 'approved').length;
  const avgTwilightRelevance = cohort.opportunity_instances
    .filter((o) => o.ai_score_snapshot)
    .reduce((acc, o) => acc + Number(o.ai_score_snapshot!.twilight_relevance), 0)
    / Math.max(1, totalOpportunities);

  log.info({
    experimentCohortId,
    cohortName: cohort.name,
    totalOpportunities,
    approved,
    avgTwilightRelevance: avgTwilightRelevance.toFixed(3),
  }, 'Experiment report generated');
}
