import type PgBoss from 'pg-boss';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '@tve/config';
import { enqueue, JobType } from '@tve/jobs';
import { TwilightUtilityAssessor } from '@tve/twilight-utility';
import { Decimal } from 'decimal.js';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.utility-assess');

export async function handleUtilityAssess(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.UTILITY_ASSESS]>,
  db: PrismaClient,
  _env: Env,
  boss: PgBoss,
): Promise<void> {
  const { positionInstanceId } = job.data;

  const position = await db.position_instance.findUnique({
    where: { id: positionInstanceId },
    include: {
      pnl_ledger_entries: true,
      execution_plan: { select: { opportunity_instance_id: true } },
      venue_orders: { select: { venue: true } },
    },
  });

  if (!position) return;

  // Idempotency: skip if already assessed
  const existing = await db.twilight_utility_assessment.findUnique({
    where: { position_instance_id: positionInstanceId },
  });
  if (existing) {
    log.debug({ positionInstanceId }, 'Utility already assessed — skipping');
    return;
  }

  // Sum PnL components
  const totalPnl = position.pnl_ledger_entries.reduce(
    (acc, e) => acc.plus(new Decimal(e.amount_usd.toString())),
    new Decimal(0),
  );

  const fundingPnl = position.pnl_ledger_entries
    .filter((e) => e.entry_type === 'funding')
    .reduce((acc, e) => acc.plus(new Decimal(e.amount_usd.toString())), new Decimal(0));

  const hasTwilightLeg = position.venue_orders.some((o) => o.venue === 'TWILIGHT');

  // Counterfactual: assume CEX-only would have yielded 85% of total
  const counterfactualPnl = totalPnl.times('0.85');

  const assessor = new TwilightUtilityAssessor();
  const assessment = assessor.assess({
    positionInstanceId,
    category: position.category,
    twilightFundingRateAvg: hasTwilightLeg ? fundingPnl.div(Math.max(1, position.pnl_ledger_entries.filter((e) => e.entry_type === 'funding').length)) : new Decimal(0),
    cexFundingRateAvg: new Decimal(0),
    actualPnlUsd: totalPnl,
    counterfactualPnlUsd: counterfactualPnl,
    twilightExecutionHealthy: true,
    poolSkewFavorable: true,
  });

  await db.twilight_utility_assessment.create({
    data: {
      position_instance_id: positionInstanceId,
      label: assessment.label,
      deterministic_reason: assessment.deterministicReason,
      factors_json: assessment.factors as never,
      counterfactual_pnl_usd: counterfactualPnl,
      actual_pnl_usd: totalPnl,
      twilight_incremental_value_usd: assessment.twilightIncrementalValueUsd,
      assessed_at: new Date(),
    },
  });

  log.info({ positionInstanceId, label: assessment.label }, 'Twilight utility assessed');

  const opportunityInstanceId = position.execution_plan?.opportunity_instance_id;
  if (opportunityInstanceId) {
    await enqueue(boss, JobType.COUNTERFACTUAL_COMPUTE, { opportunityInstanceId });
  }
}
