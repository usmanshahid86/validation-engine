import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { assignCohort } from '@tve/experiments';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.experiment-track');

export async function handleExperimentTrack(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.EXPERIMENT_TRACK]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { positionInstanceId } = job.data;

  // Assign the position's opportunity to the cohort
  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
    include: { execution_plan: { select: { opportunity_instance_id: true } } },
  });

  if (!position) return;

  const opportunityInstanceId = position.execution_plan?.opportunity_instance_id;
  if (!opportunityInstanceId) return;

  const result = await assignCohort(db, opportunityInstanceId);

  log.info({ positionInstanceId, opportunityInstanceId, cohortId: result.cohortId, assigned: result.assigned }, 'Experiment cohort tracking complete');
}
