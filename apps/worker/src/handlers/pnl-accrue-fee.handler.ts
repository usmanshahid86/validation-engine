import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';
import { Prisma } from '@prisma/client';
import { JobType } from '@tve/jobs';

const log = getLogger('handler.pnl-accrue-fee');

export async function handlePnlAccrueFee(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.PNL_ACCRUE_FEE]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { venueOrderId } = job.data;

  const order = await db.venue_order.findUnique({
    where: { id: venueOrderId },
    include: { venue_fills: true },
  });

  if (!order || !order.position_instance_id) return;

  // Idempotency: skip if fee entry already exists for this order
  const existing = await db.pnl_ledger_entry.findFirst({
    where: { position_instance_id: order.position_instance_id, entry_type: 'fee', venue_order_id: venueOrderId },
  });
  if (existing) {
    log.debug({ venueOrderId }, 'Fee already accrued — skipping');
    return;
  }

  // Sum fee amounts from fills
  const totalFeeUsd = order.venue_fills.reduce(
    (acc, fill) => acc.plus(new Prisma.Decimal(fill.fee_usd?.toString() ?? '0')),
    new Prisma.Decimal(0),
  );

  if (totalFeeUsd.lte(0)) return;

  await db.pnl_ledger_entry.create({
    data: {
      position_instance_id: order.position_instance_id,
      venue_order_id: venueOrderId,
      entry_type: 'fee',
      amount_usd: totalFeeUsd.negated(), // fees are costs (negative PnL)
      accrued_at: new Date(),
    },
  });

  log.debug({ venueOrderId, feeUsd: totalFeeUsd.toFixed(4) }, 'Fee accrued to PnL ledger');
}
