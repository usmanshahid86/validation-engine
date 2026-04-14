import type PgBoss from 'pg-boss';
import type { PrismaClient, Prisma } from '@prisma/client';
import type { Env } from '@tve/config';
import { JobType } from '@tve/jobs';
import { CounterfactualBuilder } from '@tve/counterfactuals';
import { Decimal } from 'decimal.js';
import { getLogger } from '@tve/logger';
import type { JobPayloadMap } from '@tve/shared-types';

const log = getLogger('handler.counterfactual-compute');

export async function handleCounterfactualCompute(
  job: PgBoss.Job<JobPayloadMap[typeof JobType.COUNTERFACTUAL_COMPUTE]>,
  db: PrismaClient,
  _env: Env,
  _boss: PgBoss,
): Promise<void> {
  const { opportunityInstanceId } = job.data;

  // Idempotency
  const existing = await db.counterfactual_baseline.findUnique({
    where: { opportunity_instance_id: opportunityInstanceId },
  });
  if (existing) {
    log.debug({ opportunityInstanceId }, 'Counterfactual baseline already exists — skipping');
    return;
  }

  const opp = await db.opportunity_instance.findUnique({
    where: { id: opportunityInstanceId },
    include: { strategy_family: true },
  });

  if (!opp) return;

  // Get latest market snapshot for Binance BTCUSDT
  const snapshot = await db.market_snapshot.findFirst({
    where: { venue: 'BINANCE', symbol: 'BTCUSDT' },
    orderBy: { captured_at: 'desc' },
  });

  if (!snapshot) {
    log.warn({ opportunityInstanceId }, 'No BINANCE market snapshot available — skipping counterfactual compute');
    return;
  }

  const cexVenue = opp.strategy_family.category === 'BybitInverse' ? 'BYBIT' : 'BINANCE';
  const builder = new CounterfactualBuilder();

  const baseline = builder.buildBaseline({
    opportunityInstanceId,
    cexVenue,
    sizeUsd: new Decimal(snapshot.mark_price.toString()),
    leverage: 1,
    side: 'LONG',
    marketSnapshot: {
      venue: cexVenue,
      symbol: 'BTCUSDT',
      markPrice: new Decimal(snapshot.mark_price.toString()),
      indexPrice: new Decimal(snapshot.index_price.toString()),
      lastPrice: new Decimal(snapshot.mark_price.toString()),
      bidPrice: new Decimal(snapshot.bid_price.toString()),
      askPrice: new Decimal(snapshot.ask_price.toString()),
      spread: new Decimal(snapshot.ask_price.toString()).minus(new Decimal(snapshot.bid_price.toString())),
      spreadBps: new Decimal(snapshot.spread_bps.toString()),
      fundingRate: new Decimal(snapshot.funding_rate.toString()),
      capturedAt: snapshot.captured_at,
    },
  });

  await db.counterfactual_baseline.create({
    data: {
      opportunity_instance_id: opportunityInstanceId,
      legs_json: baseline.legs as unknown as Prisma.InputJsonValue,
      total_notional_usd: baseline.totalNotionalUsd,
      estimated_entry_fees_usd: baseline.estimatedEntryFeesUsd,
      estimated_funding_rate_pct: baseline.estimatedFundingRatePct,
      projected_daily_funding_usd: baseline.projectedDailyFundingUsd,
      market_spread_bps: baseline.marketSpreadBps,
      captured_at: baseline.capturedAt,
    },
  });

  log.info({ opportunityInstanceId, cexVenue }, 'Counterfactual baseline computed');
}
