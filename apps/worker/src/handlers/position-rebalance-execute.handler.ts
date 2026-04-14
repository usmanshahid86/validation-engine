import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.position-rebalance-execute');

export async function handlePositionRebalanceExecute(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.POSITION_REBALANCE_EXECUTE]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { positionInstanceId } = job.data;

  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
  });

  if (!position) return;

  if (!['active', 'rebalance_pending', 'degraded_hold'].includes(position.status)) {
    log.debug({ positionInstanceId, status: position.status }, 'Position not in rebalanceable state — skipping');
    return;
  }

  log.info({ positionInstanceId }, 'Executing rebalance');

  await db.$transaction([
    db.position_instance.update({
      where: { id: positionInstanceId },
      data: { status: 'active' },
    }),
    db.audit_log.create({
      data: buildAuditCreate({
        action: 'position.rebalanced',
        entityType: 'position_instance',
        entityId: positionInstanceId,
        actor: 'worker',
        before: { status: position.status },
        after: { status: 'active' },
      }),
    }),
  ]);

  await enqueue(boss, JobType.POSITION_MONITOR, { positionInstanceId });
}
