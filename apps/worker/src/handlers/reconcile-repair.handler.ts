import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.reconcile-repair');

export async function handleReconcileRepair(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.RECONCILE_REPAIR]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { reconciliationRunId } = job.data;

  const run = await db.reconciliation_run.findUnique({
    where: { id: reconciliationRunId },
  });

  if (!run) return;

  log.info({ reconciliationRunId, scope: run.scope, outcome: run.outcome }, 'Reconciliation repair job — repairs already applied inline by ReconciliationService');
}
