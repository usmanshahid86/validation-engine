import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.position-emergency-exit');

export async function handlePositionEmergencyExit(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.POSITION_EMERGENCY_EXIT]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { positionInstanceId } = job.data;

  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
    include: { venue_orders: true },
  });

  if (!position) return;

  if (position.status === 'emergency_neutralized' || position.status === 'closed') {
    log.debug({ positionInstanceId }, 'Position already exited — skipping emergency exit');
    return;
  }

  log.warn({ positionInstanceId }, 'EMERGENCY EXIT triggered');

  // Cancel all open orders immediately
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
      data: { status: 'emergency_neutralized', closed_at: new Date() },
    }),
    db.audit_log.create({
      data: buildAuditCreate({
        action: 'position.emergency_neutralized',
        entityType: 'position_instance',
        entityId: positionInstanceId,
        actor: 'worker',
        before: { status: position.status },
        after: { status: 'emergency_neutralized' },
      }),
    }),
  ]);

  log.warn({ positionInstanceId }, 'Emergency exit complete');

  await enqueue(boss, JobType.UTILITY_ASSESS, { positionInstanceId });
}
