import type PgBoss from 'pg-boss';
import { type PrismaClient, Prisma } from '@prisma/client';
import type { Env } from '@tve/config';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.position-snapshot');

export async function handlePositionSnapshot(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.POSITION_SNAPSHOT]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { positionInstanceId } = job.data;

  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
  });

  if (!position) return;

  await db.position_snapshot.create({
    data: {
      position_instance_id: positionInstanceId,
      net_delta_usd: position.net_delta_usd,
      total_notional_usd: position.total_notional_usd,
      unrealized_pnl_usd: new Prisma.Decimal(0),
      funding_accrued_usd: new Prisma.Decimal(0),
      captured_at: new Date(),
    },
  });

  log.debug({ positionInstanceId }, 'Position snapshot captured');
}
