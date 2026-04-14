import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { buildAuditCreate } from '@tve/audit';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.position-exit-trigger');

export async function handlePositionExitTrigger(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.POSITION_EXIT_TRIGGER]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { positionInstanceId, reason } = job.data;

  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
  });

  if (!position) return;

  // Skip terminal states
  if (['closing', 'closed', 'reconciled', 'attributed', 'reported', 'emergency_neutralized'].includes(position.status)) {
    log.debug({ positionInstanceId, status: position.status }, 'Position already in exit state — skipping');
    return;
  }

  log.info({ positionInstanceId, reason }, 'Exit trigger fired');

  const exitTemplate = 'normal_unwind';

  await db.$transaction([
    db.position_instance.update({
      where: { id: positionInstanceId },
      data: { status: 'closing' },
    }),
    db.audit_log.create({
      data: buildAuditCreate({
        action: 'position.exit_triggered',
        entityType: 'position_instance',
        entityId: positionInstanceId,
        actor: 'worker',
        before: { status: position.status },
        after: { status: 'closing', reason, exitTemplate },
      }),
    }),
  ]);

  await enqueue(boss, JobType.POSITION_EXIT_EXECUTE, {
    positionInstanceId,
    template: exitTemplate,
  });
}
