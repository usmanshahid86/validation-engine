import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { checkRebalanceNeeded } from '@tve/rebalancing';
import { calculateHedgeStatus, type LegState } from '@tve/positions';
import { Decimal } from 'decimal.js';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.position-rebalance-check');

export async function handlePositionRebalanceCheck(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.POSITION_REBALANCE_CHECK]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { positionInstanceId } = job.data;

  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
    include: {
      venue_orders: {
        include: { venue_fills: true },
      },
    },
  });

  if (!position) return;

  // Only check active positions
  if (!['active', 'hedged', 'degraded_hold'].includes(position.status)) {
    return;
  }

  // Map venue_orders to LegState
  const legs: LegState[] = position.venue_orders.map((o) => ({
    venue: o.venue,
    sizeUsd: new Decimal(o.size_usd.toString()),
    side: o.side as 'LONG' | 'SHORT',
    fillConfirmed: o.status === 'filled',
    isHedgeLeg: o.is_hedge_leg,
    isAmbiguous: false,
  }));

  const hedgeStatus = calculateHedgeStatus(legs);
  const rebalanceCheck = checkRebalanceNeeded(hedgeStatus);

  if (rebalanceCheck.needsRebalance) {
    log.info(
      { positionInstanceId, driftPct: rebalanceCheck.driftPct.toFixed(4), reason: rebalanceCheck.reason },
      'Rebalance needed — enqueuing rebalance execution',
    );

    await db.position_instance.update({
      where: { id: positionInstanceId },
      data: { status: 'rebalance_pending' },
    });

    await enqueue(boss, JobType.POSITION_REBALANCE_EXECUTE, { positionInstanceId });
  } else {
    log.debug(
      { positionInstanceId, driftPct: rebalanceCheck.driftPct.toFixed(4) },
      'No rebalance needed',
    );
  }
}
