import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.execution-rollback');

export async function handleExecutionRollback(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.EXECUTION_ROLLBACK]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { executionPlanId, reason } = job.data;

  const plan = await db.execution_plan.findUnique({
    where: { id: executionPlanId },
    include: { position_instances: true },
  });

  if (!plan) return;

  // Skip only truly terminal states that require no cleanup. 'failed' is NOT skipped
  // because the dispatch handler marks the plan failed before enqueuing rollback —
  // rollback must still clean up orphaned positions and orders.
  if (plan.status === 'abandoned' || plan.status === 'completed') {
    log.debug({ executionPlanId, status: plan.status }, 'Plan in terminal state — skipping rollback');
    return;
  }

  log.warn({ executionPlanId, reason }, 'Rolling back execution plan');

  // Cancel any open venue orders for positions in this plan
  for (const position of plan.position_instances) {
    await db.venue_order.updateMany({
      where: {
        position_instance_id: position.id,
        status: { in: ['open', 'partially_filled', 'pending'] },
      },
      data: { status: 'cancelled' },
    });

    await db.position_instance.updateMany({
      where: { id: position.id, status: { notIn: ['closed', 'emergency_neutralized'] } },
      data: { status: 'closing' },
    });
  }

  await db.$transaction([
    db.execution_plan.update({
      where: { id: executionPlanId },
      data: { status: 'failed' },
    }),
    db.audit_log.create({
      data: buildAuditCreate({
        action: 'execution_plan.rolled_back',
        entityType: 'execution_plan',
        entityId: executionPlanId,
        actor: 'worker',
        before: { status: plan.status },
        after: { status: 'failed', reason },
      }),
    }),
  ]);

  log.info({ executionPlanId, reason }, 'Execution rollback complete');
}
