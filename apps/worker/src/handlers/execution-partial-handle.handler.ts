import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.execution-partial-handle');

export async function handleExecutionPartialHandle(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.EXECUTION_PARTIAL_HANDLE]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { executionPlanId } = job.data;

  const plan = await db.execution_plan.findUnique({
    where: { id: executionPlanId },
    include: { position_instances: true },
  });

  if (!plan) return;

  if (plan.status === 'completed' || plan.status === 'failed' || plan.status === 'abandoned') {
    log.debug({ executionPlanId, status: plan.status }, 'Plan already terminal — skipping partial handle');
    return;
  }

  log.warn({ executionPlanId }, 'Partial execution detected — marking partially_executed');

  await db.$transaction([
    db.execution_plan.update({
      where: { id: executionPlanId },
      data: { status: 'partially_executed' },
    }),
    db.audit_log.create({
      data: buildAuditCreate({
        action: 'execution_plan.partially_executed',
        entityType: 'execution_plan',
        entityId: executionPlanId,
        actor: 'worker',
        before: { status: plan.status },
        after: { status: 'partially_executed' },
      }),
    }),
  ]);

  // Continue monitoring the position
  for (const position of plan.position_instances) {
    await enqueue(boss, JobType.POSITION_MONITOR, { positionInstanceId: position.id });
  }
}
