import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.position-exit-execute');

export async function handlePositionExitExecute(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.POSITION_EXIT_EXECUTE]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { positionInstanceId, template } = job.data;

  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
    include: { venue_orders: true },
  });

  if (!position) return;

  if (position.status === 'closed' || position.status === 'emergency_neutralized') {
    log.debug({ positionInstanceId }, 'Position already closed — skipping exit execute');
    return;
  }

  log.info({ positionInstanceId, template }, 'Executing position exit');

  // Cancel any remaining open orders
  await db.venue_order.updateMany({
    where: {
      position_instance_id: positionInstanceId,
      status: { in: ['open', 'partially_filled', 'pending'] },
    },
    data: { status: 'cancelled' },
  });

  await db.$transaction([
    db.position_instance.update({
      where: { id: positionInstanceId },
      data: { status: 'closed', closed_at: new Date() },
    }),
    db.audit_log.create({
      data: buildAuditCreate({
        action: 'position.closed',
        entityType: 'position_instance',
        entityId: positionInstanceId,
        actor: 'worker',
        before: { status: position.status },
        after: { status: 'closed', template },
      }),
    }),
  ]);

  log.info({ positionInstanceId }, 'Position closed — enqueuing utility assessment');

  await enqueue(boss, JobType.UTILITY_ASSESS, { positionInstanceId });
}
